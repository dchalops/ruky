import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, WalletEntry } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { SystemParamsService } from './system-params.service';

type Db = Prisma.TransactionClient;

/** Thrown inside a debit when the balance does not cover the amount. */
export class InsufficientBalanceError extends Error {
  constructor(readonly balance: number) {
    super(`Saldo insuficiente (${balance.toFixed(2)})`);
  }
}

export interface WalletCreditInput {
  userId: string;
  amount: number;
  type: string;
  description: string;
  idempotencyKey: string;
  bookingId?: string | null;
  transactionId?: string | null;
  /** Default: WALLET_CREDIT_VALID_DAYS. */
  validDays?: number;
}

const EXPIRY_SWEEP_MS = 10 * 60 * 1000;

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Passenger wallet ("saldo a favor"): ledger in wallet_entries. Credits are
 * spent FIFO by expiry; a periodic sweep expires leftovers. Every movement
 * writes an outbox event so notification-service can push it.
 */
@Injectable()
export class WalletService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WalletService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly params: SystemParamsService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      this.expireDue().catch((e) => this.logger.warn(`wallet expiry sweep failed: ${e}`));
    }, EXPIRY_SWEEP_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async balance(userId: string, db: Db = this.prisma): Promise<number> {
    const agg = await db.walletEntry.aggregate({
      _sum: { remaining: true },
      where: { userId, amount: { gt: 0 }, remaining: { gt: 0 }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    });
    return round2(Number(agg._sum.remaining ?? 0));
  }

  /** GET /payments/wallet/me */
  async summary(userId: string) {
    const [balance, credits, movements, minHours, validDays] = await Promise.all([
      this.balance(userId),
      this.prisma.walletEntry.findMany({
        where: { userId, amount: { gt: 0 }, remaining: { gt: 0 }, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        orderBy: { expiresAt: 'asc' },
      }),
      this.prisma.walletEntry.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.params.cancelCreditMinHours(),
      this.params.creditValidDays(),
    ]);
    return {
      balance,
      currency: 'USD',
      rules: { cancelCreditMinHours: minHours, creditValidDays: validDays },
      credits: credits.map((c) => ({
        id: c.id,
        remaining: Number(c.remaining),
        amount: Number(c.amount),
        expiresAt: c.expiresAt,
        description: c.description,
      })),
      movements: movements.map((m) => ({
        id: m.id,
        type: m.type,
        amount: Number(m.amount),
        description: m.description,
        expiresAt: m.expiresAt,
        bookingId: m.bookingId,
        createdAt: m.createdAt,
      })),
    };
  }

  /**
   * Adds a credit (idempotent by key) + outbox `wallet.credited`. Returns
   * null when the key was already used. Pass `db` to join a transaction.
   */
  async credit(input: WalletCreditInput, db?: Db): Promise<WalletEntry | null> {
    const amount = round2(input.amount);
    if (!(amount > 0)) return null;
    const days = input.validDays ?? (await this.params.creditValidDays());
    const expiresAt = new Date(Date.now() + days * 24 * 3600 * 1000);
    const run = async (tx: Db) => {
      const existing = await tx.walletEntry.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
      if (existing) return null;
      const entry = await tx.walletEntry.create({
        data: {
          userId: input.userId,
          type: input.type,
          amount,
          remaining: amount,
          expiresAt,
          bookingId: input.bookingId ?? null,
          transactionId: input.transactionId ?? null,
          description: input.description.slice(0, 300),
          idempotencyKey: input.idempotencyKey,
        },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'WALLET',
          aggregateId: input.userId,
          eventType: 'wallet.credited',
          payload: {
            userId: input.userId,
            entryId: entry.id,
            type: input.type,
            amount,
            currency: 'USD',
            expiresAt: expiresAt.toISOString(),
            description: entry.description,
            bookingId: input.bookingId ?? null,
          },
        },
      });
      return entry;
    };
    try {
      return db ? await run(db) : await this.prisma.$transaction(run);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return null;
      throw error;
    }
  }

  /**
   * Spends `amount` FIFO (earliest expiry first) inside `db`. Throws
   * InsufficientBalanceError when the unexpired balance is lower.
   */
  async debit(
    db: Db,
    input: { userId: string; amount: number; description: string; idempotencyKey: string; bookingId?: string; transactionId?: string },
  ): Promise<WalletEntry> {
    const amount = round2(input.amount);
    // Lock the passenger's live credits for the duration of the transaction.
    const credits = await db.$queryRaw<{ id: string; remaining: Prisma.Decimal }[]>`
      SELECT id, remaining FROM wallet_entries
      WHERE user_id = ${input.userId}::uuid AND amount > 0 AND remaining > 0
        AND (expires_at IS NULL OR expires_at > NOW())
      ORDER BY expires_at ASC NULLS LAST, created_at ASC
      FOR UPDATE`;
    const available = round2(credits.reduce((s, c) => s + Number(c.remaining), 0));
    if (available + 1e-9 < amount) throw new InsufficientBalanceError(available);

    let left = amount;
    for (const c of credits) {
      if (left <= 0) break;
      const take = round2(Math.min(left, Number(c.remaining)));
      await db.walletEntry.update({ where: { id: c.id }, data: { remaining: { decrement: take } } });
      left = round2(left - take);
    }
    return db.walletEntry.create({
      data: {
        userId: input.userId,
        type: 'BOOKING_PAYMENT',
        amount: -amount,
        remaining: 0,
        bookingId: input.bookingId ?? null,
        transactionId: input.transactionId ?? null,
        description: input.description.slice(0, 300),
        idempotencyKey: input.idempotencyKey,
      },
    });
  }

  /** Records a forfeited cancellation (nothing credited) and notifies it. */
  async notifyForfeited(
    db: Db,
    input: { userId: string; bookingId: string; amount: number; minHours: number },
  ): Promise<void> {
    await db.outboxEvent.create({
      data: {
        aggregateType: 'WALLET',
        aggregateId: input.userId,
        eventType: 'wallet.credit_forfeited',
        payload: { ...input, amount: round2(input.amount), currency: 'USD' },
      },
    });
  }

  /** Expires credits past their date: EXPIRED debit + `wallet.expired`. */
  async expireDue(now = new Date()): Promise<number> {
    const due = await this.prisma.walletEntry.findMany({
      where: { amount: { gt: 0 }, remaining: { gt: 0 }, expiresAt: { lte: now } },
      take: 500,
    });
    let expired = 0;
    for (const c of due) {
      const ok = await this.prisma.$transaction(async (db) => {
        const upd = await db.walletEntry.updateMany({
          where: { id: c.id, remaining: { gt: 0 } },
          data: { remaining: 0 },
        });
        if (upd.count === 0) return false;
        const lost = Number(c.remaining);
        await db.walletEntry.create({
          data: {
            userId: c.userId,
            type: 'EXPIRED',
            amount: -lost,
            remaining: 0,
            description: `Saldo vencido (${c.description})`.slice(0, 300),
            idempotencyKey: `expired:${c.id}`,
          },
        });
        await db.outboxEvent.create({
          data: {
            aggregateType: 'WALLET',
            aggregateId: c.userId,
            eventType: 'wallet.expired',
            payload: { userId: c.userId, amount: round2(lost), currency: 'USD', entryId: c.id },
          },
        });
        return true;
      });
      if (ok) expired += 1;
    }
    if (expired) this.logger.log(`wallet: ${expired} credit(s) expired`);
    return expired;
  }
}
