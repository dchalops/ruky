import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { CatalogClient } from '../../clients/catalog.client';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { notFound } from '../../common/errors';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  addMonths,
  BillingMode,
  BlockReason,
  isBillingMode,
  computeAccess,
  currentPeriod,
  DEFAULT_BLOCK_MESSAGES,
  DriverAccess,
  hasBonusDays,
  isSubscriptionActive,
  nextUnpaidPeriod,
  PaymentMethod,
} from './subscription.policy';

export interface RecordPaymentInput {
  months: number;
  amountPerMonth?: number;
  method: PaymentMethod;
  note?: string | null;
}

/**
 * Monthly subscription payments and administrative blocks of drivers. The
 * driver app is enabled only with the current month paid and no block
 * (see subscription.policy.ts).
 */
@Injectable()
export class SubscriptionService implements OnModuleInit, OnModuleDestroy {
  readonly monthlyFee: number;
  private readonly logger = new Logger(SubscriptionService.name);
  /** Global billing mode (catalog DRIVER_BILLING_MODE_DEFAULT), refreshed every minute. */
  private defaultMode: BillingMode = 'SUBSCRIPTION';
  private refreshTimer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly catalog?: CatalogClient,
  ) {
    this.monthlyFee = Number(config.get('DRIVER_MONTHLY_FEE') ?? 25);
  }

  onModuleInit() {
    void this.refreshDefaultMode();
    this.refreshTimer = setInterval(() => void this.refreshDefaultMode(), 60_000);
    this.refreshTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.refreshTimer) clearInterval(this.refreshTimer);
  }

  async refreshDefaultMode(): Promise<BillingMode> {
    const value = (await this.catalog?.systemParameter('DRIVER_BILLING_MODE_DEFAULT'))?.toUpperCase();
    if (isBillingMode(value)) this.defaultMode = value;
    else if (value) this.logger.warn(`Invalid DRIVER_BILLING_MODE_DEFAULT "${value}"; keeping ${this.defaultMode}`);
    return this.defaultMode;
  }

  get globalBillingMode(): BillingMode {
    return this.defaultMode;
  }

  /** The driver's own mode, else the global default. */
  billingMode(profile: { billingMode?: string | null }): BillingMode {
    return isBillingMode(profile.billingMode) ? profile.billingMode : this.defaultMode;
  }

  /** Commission debt per driver (payment-service), cached 1 min. */
  private readonly debts = new Map<string, { debt: number | null; at: number }>();

  /** Debt of a COMMISSION driver from payment-service; null = unknown (never blocks). */
  async commissionDebt(driverId: string): Promise<number | null> {
    const cached = this.debts.get(driverId);
    if (cached && Date.now() - cached.at < 60_000) return cached.debt;
    let debt: number | null = null;
    try {
      const base = this.config.get<string>('PAYMENT_SERVICE_URL') || 'http://payment-service:3009';
      const res = await fetch(`${base}/api/v1/internal/drivers/${driverId}/commission-debt`, {
        headers: { 'x-internal-api-key': this.config.get<string>('INTERNAL_API_KEY') || '' },
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) debt = Number(((await res.json()) as { debt?: number }).debt ?? 0);
    } catch {
      debt = null;
    }
    this.debts.set(driverId, { debt, at: Date.now() });
    return debt;
  }

  /** Max commission debt before a COMMISSION driver is blocked (catalog, default 20). */
  async maxCommissionDebt(): Promise<number> {
    const raw = await this.catalog?.systemParameter('DRIVER_MAX_COMMISSION_DEBT');
    const n = Number((raw ?? '').replace(',', '.'));
    return raw && Number.isFinite(n) && n >= 0 ? n : 20;
  }

  /**
   * access() plus the commission rule: a COMMISSION driver who owes more than
   * DRIVER_MAX_COMMISSION_DEBT can't work until the debt is paid (Panel →
   * Comisiones → Registrar pago). Payment-service down → not blocked.
   */
  async accessWithDebt(profile: {
    id: string;
    subscriptionPaidThrough?: string | null;
    subscriptionBonusUntil?: Date | null;
    blockReason?: string | null;
    blockMessage?: string | null;
    billingMode?: string | null;
  }): Promise<DriverAccess> {
    const base = this.access(profile);
    if (!base.enabled || this.billingMode(profile) !== 'COMMISSION') return base;
    const [debt, max] = await Promise.all([this.commissionDebt(profile.id), this.maxCommissionDebt()]);
    if (debt === null || debt <= max) return base;
    const account = (await this.catalog?.systemParameter('BANK_TRANSFER_ACCOUNT')) ?? '';
    return {
      enabled: false,
      reason: 'COMMISSION_DEBT',
      message:
        `Debes $${debt.toFixed(2)} en comisiones de carreras cobradas en efectivo o transferencia ` +
        `(máximo permitido $${max.toFixed(2)}). Paga a Ruky para seguir trabajando` +
        (account ? `: ${account}` : '.'),
    };
  }

  access(profile: {
    subscriptionPaidThrough?: string | null;
    subscriptionBonusUntil?: Date | null;
    blockReason?: string | null;
    blockMessage?: string | null;
    billingMode?: string | null;
  }): DriverAccess {
    return computeAccess(profile, this.monthlyFee, new Date(), this.billingMode(profile));
  }

  /** Panel: SUBSCRIPTION | COMMISSION for this driver, or null = global default. */
  async setBillingMode(driverId: string, mode: BillingMode | null) {
    await this.ensureDriver(driverId);
    await this.prisma.driverProfile.update({ where: { id: driverId }, data: { billingMode: mode } });
    return this.view(driverId);
  }

  async view(driverId: string) {
    const profile = await this.prisma.driverProfile.findUnique({
      where: { id: driverId },
      include: { subscriptionPayments: { orderBy: [{ period: 'desc' }, { createdAt: 'desc' }] } },
    });
    if (!profile) {
      throw notFound('PROFILE_NOT_FOUND', `No se encontró un perfil de conductor con ID ${driverId}`);
    }
    return {
      driverId: profile.id,
      // Effective mode; billingModeOverride null = follows the global default.
      billingMode: this.billingMode(profile),
      billingModeOverride: isBillingMode(profile.billingMode) ? profile.billingMode : null,
      defaultBillingMode: this.defaultMode,
      monthlyFee: this.monthlyFee,
      currency: 'USD',
      currentPeriod: currentPeriod(),
      paidThrough: profile.subscriptionPaidThrough ?? null,
      subscriptionActive:
        isSubscriptionActive(profile.subscriptionPaidThrough) ||
        hasBonusDays(profile.subscriptionBonusUntil),
      bonusUntil: profile.subscriptionBonusUntil ?? null,
      block: profile.blockReason
        ? {
            reason: profile.blockReason,
            message: profile.blockMessage ?? '',
            blockedAt: profile.blockedAt?.toISOString() ?? null,
            blockedBy: profile.blockedBy ?? null,
          }
        : null,
      access: this.access(profile),
      payments: profile.subscriptionPayments.map((p) => ({
        id: p.id,
        period: p.period,
        amount: Number(p.amount),
        method: p.method,
        note: p.note,
        recordedBy: p.recordedBy,
        createdAt: p.createdAt.toISOString(),
      })),
    };
  }

  /** Records `months` payments starting at the first unpaid month. */
  async recordPayment(driverId: string, input: RecordPaymentInput, staffId: string | null) {
    const profile = await this.prisma.driverProfile.findUnique({ where: { id: driverId } });
    if (!profile) {
      throw notFound('PROFILE_NOT_FOUND', `No se encontró un perfil de conductor con ID ${driverId}`);
    }
    const amount = new Prisma.Decimal((input.amountPerMonth ?? this.monthlyFee).toFixed(2));
    const first = nextUnpaidPeriod(profile.subscriptionPaidThrough);
    const periods = Array.from({ length: input.months }, (_, i) => addMonths(first, i));

    await this.prisma.$transaction(async (tx) => {
      for (const period of periods) {
        await tx.driverSubscriptionPayment.upsert({
          where: { driverId_period: { driverId, period } },
          update: {},
          create: {
            driverId,
            period,
            amount,
            method: input.method,
            note: input.note?.trim() || null,
            recordedBy: staffId,
          },
        });
      }
      await tx.driverProfile.update({
        where: { id: driverId },
        data: {
          subscriptionPaidThrough: periods[periods.length - 1],
          // A payment lifts a "falta de pago" block automatically.
          ...(profile.blockReason === 'PAYMENT_PENDING'
            ? { blockReason: null, blockMessage: null, blockedAt: null, blockedBy: null }
            : {}),
        },
      });
    });
    return this.view(driverId);
  }

  async block(driverId: string, reason: BlockReason, message: string | undefined, staffId: string | null) {
    await this.ensureDriver(driverId);
    await this.prisma.driverProfile.update({
      where: { id: driverId },
      data: {
        blockReason: reason,
        blockMessage: message?.trim() || DEFAULT_BLOCK_MESSAGES[reason],
        blockedAt: new Date(),
        blockedBy: staffId,
      },
    });
    return this.view(driverId);
  }

  async unblock(driverId: string) {
    await this.ensureDriver(driverId);
    await this.prisma.driverProfile.update({
      where: { id: driverId },
      data: { blockReason: null, blockMessage: null, blockedAt: null, blockedBy: null },
    });
    return this.view(driverId);
  }

  private async ensureDriver(driverId: string) {
    const exists = await this.prisma.driverProfile.findUnique({ where: { id: driverId }, select: { id: true } });
    if (!exists) {
      throw notFound('PROFILE_NOT_FOUND', `No se encontró un perfil de conductor con ID ${driverId}`);
    }
  }
}

