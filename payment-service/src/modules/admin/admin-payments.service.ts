import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RefundsService } from '../refunds/refunds.service';
import { BUSINESS_TZ, round2 } from '../earnings/earnings.service';
import { TransferReceiptsService } from '../payments/transfer-receipts.service';
import { WalletService } from '../payments/wallet.service';
import { TX_PENDING_VERIFICATION, TX_REJECTED } from '../payments/payment-method.constants';
import { AdminRefundDto, ListAdminPaymentsQuery, RevenueQuery } from './dto/admin.dto';

/** Ecuador has no DST: local time is always UTC-5. */
const LOCAL_OFFSET = '-05:00';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** admin-web status → raw transaction statuses */
const STATUS_FILTER: Record<string, string[]> = {
  // PENDING_COLLECTION: cash booking confirmed, collected by the driver at drop-off
  PENDING: ['PENDING', 'PROCESSING', 'AUTHORIZED', 'PENDING_COLLECTION'],
  // Bank transfer waiting for staff to check the receipt / reference
  REVIEW: [TX_PENDING_VERIFICATION],
  COMPLETED: ['SUCCEEDED'],
  REFUNDED: ['REVERSED'],
  FAILED: ['FAILED', 'VOIDED', 'CANCELLED', TX_REJECTED],
};

export interface AdminPaymentView {
  id: string;
  bookingId: string | null;
  dispatchRequestId: string | null;
  userId: string;
  driverId: string | null;
  type: string;
  amount: number;
  refundedAmount: number;
  currency: string;
  method: string;
  status: 'PENDING' | 'REVIEW' | 'COMPLETED' | 'REFUNDED' | 'FAILED';
  rawStatus: string;
  /** TRANSFER: number the passenger typed, signed receipt link, review data. */
  transferReference: string | null;
  receiptUrl: string | null;
  receiptType: 'image' | 'pdf' | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  manualRefundDue: number | null;
  gateway: string;
  gatewayRef: string | null;
  createdAt: Date;
  updatedAt: Date;
  refundedAt: Date | null;
  refundReason: string | null;
}

type TxWithRefunds = Prisma.TransactionGetPayload<{ include: { refunds: true } }>;

@Injectable()
export class AdminPaymentsService {
  private readonly logger = new Logger(AdminPaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly refunds: RefundsService,
    private readonly receipts: TransferReceiptsService,
    private readonly wallet?: WalletService,
  ) {}

  private view(tx: TxWithRefunds): AdminPaymentView {
    const v = toAdminView(tx);
    const receiptId = asString(asMeta(tx.metadata).transferReceiptId);
    if (receiptId) {
      v.receiptUrl = this.receipts.signedPath(tx.id).url;
      v.receiptType = receiptId.endsWith('.pdf') ? 'pdf' : 'image';
    }
    return v;
  }

  /** Staff confirm the money arrived. */
  async verifyTransfer(paymentId: string, adminId: string): Promise<AdminPaymentView> {
    const tx = await this.pendingTransfer(paymentId);
    const updated = await this.prisma.transaction.updateMany({
      where: { id: tx.id, status: TX_PENDING_VERIFICATION },
      data: {
        status: 'SUCCEEDED',
        metadata: {
          ...asMeta(tx.metadata),
          reviewedBy: adminId,
          reviewedAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });
    if (updated.count === 0) throw alreadyReviewed();
    this.logger.log(`Admin ${adminId} verified transfer ${paymentId}`);
    // The booking was cancelled before the review: issue the credit it earned.
    const meta = asMeta(tx.metadata);
    const due = typeof meta.creditDue === 'number' ? meta.creditDue : 0;
    if (meta.cancelledAt && due > 0 && tx.bookingId && this.wallet) {
      await this.wallet.credit({
        userId: tx.userId,
        amount: due,
        type: 'CANCELLATION_CREDIT',
        description: 'Saldo por reserva cancelada (transferencia verificada)',
        bookingId: tx.bookingId,
        transactionId: tx.id,
        idempotencyKey: `wallet:booking_cancel:${tx.bookingId}`,
      });
    }
    return this.get(paymentId);
  }

  /**
   * Staff reject the transfer: REJECTED + payment.transfer_rejected, which
   * makes booking-service cancel the booking, free the seats and notify.
   */
  async rejectTransfer(paymentId: string, reason: string, adminId: string): Promise<AdminPaymentView> {
    const tx = await this.pendingTransfer(paymentId);
    const cleanReason = reason.trim().slice(0, 300) || 'No pudimos verificar tu transferencia';
    await this.prisma.$transaction(async (db) => {
      const updated = await db.transaction.updateMany({
        where: { id: tx.id, status: TX_PENDING_VERIFICATION },
        data: {
          status: TX_REJECTED,
          metadata: {
            ...asMeta(tx.metadata),
            reviewedBy: adminId,
            reviewedAt: new Date().toISOString(),
            rejectionReason: cleanReason,
          } as Prisma.InputJsonValue,
        },
      });
      if (updated.count === 0) throw alreadyReviewed();
      await db.outboxEvent.create({
        data: {
          aggregateType: 'TRANSACTION',
          aggregateId: tx.id,
          eventType: 'payment.transfer_rejected',
          payload: {
            transactionId: tx.id,
            bookingId: tx.bookingId,
            userId: tx.userId,
            amount: Number(tx.amount),
            currency: tx.currency,
            paymentMethod: 'TRANSFER',
            reason: cleanReason,
          },
        },
      });
    });
    this.logger.log(`Admin ${adminId} rejected transfer ${paymentId}: ${cleanReason}`);
    return this.get(paymentId);
  }

  private async pendingTransfer(paymentId: string) {
    const tx = await this.prisma.transaction.findUnique({ where: { id: paymentId } });
    if (!tx || tx.deletedAt) throw new NotFoundException('Pago no encontrado');
    if (tx.gateway !== 'TRANSFER') {
      throw new BadRequestException({ type: 'NOT_A_TRANSFER', message: 'Este pago no es una transferencia' });
    }
    if (tx.status !== TX_PENDING_VERIFICATION) throw alreadyReviewed();
    return tx;
  }

  async list(q: ListAdminPaymentsQuery) {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;

    const where: Prisma.TransactionWhereInput = {
      deletedAt: null,
      type: q.type ? q.type : { in: ['CHARGE', 'PRE_AUTHORIZATION'] },
      ...(q.status ? { status: { in: STATUS_FILTER[q.status] } } : {}),
      ...(q.userId ? { userId: q.userId } : {}),
      ...(q.driverId ? { driverId: q.driverId } : {}),
      ...(q.bookingId ? { bookingId: q.bookingId } : {}),
    };

    const createdAt: Prisma.DateTimeFilter = {};
    if (q.from) createdAt.gte = toDate(q.from, 'start');
    if (q.to) createdAt.lte = toDate(q.to, 'end');
    if (q.from || q.to) where.createdAt = createdAt;

    const search = q.search?.trim();
    if (search) {
      where.OR = UUID_RE.test(search)
        ? [{ id: search }, { bookingId: search }, { userId: search }, { driverId: search }]
        : [{ gatewayRef: { contains: search, mode: 'insensitive' } }];
    }

    const sortField = q.sortField ?? 'createdAt';
    const orderBy: Prisma.TransactionOrderByWithRelationInput[] = [
      { [sortField]: q.sortDir ?? 'desc' },
      { id: 'desc' },
    ];

    const [rows, total] = await Promise.all([
      this.prisma.transaction.findMany({
        where,
        include: { refunds: true },
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.transaction.count({ where }),
    ]);

    return {
      data: rows.map((r) => this.view(r)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async get(paymentId: string): Promise<AdminPaymentView> {
    const tx = await this.prisma.transaction.findUnique({
      where: { id: paymentId },
      include: { refunds: true },
    });
    if (!tx || tx.deletedAt) throw new NotFoundException('Pago no encontrado');
    return this.view(tx);
  }

  async refund(paymentId: string, dto: AdminRefundDto, adminId: string) {
    const tx = await this.prisma.transaction.findUnique({
      where: { id: paymentId },
      include: { refunds: true },
    });
    if (!tx || tx.deletedAt) throw new NotFoundException('Pago no encontrado');
    if (tx.status === 'REVERSED') {
      throw new ConflictException({ type: 'ALREADY_REFUNDED', message: 'El pago ya fue reembolsado' });
    }
    if (tx.status !== 'SUCCEEDED') {
      throw new ConflictException({
        type: 'PAYMENT_NOT_REFUNDABLE',
        message: `Solo se reembolsan pagos completados (estado actual: ${tx.status})`,
      });
    }

    const succeeded = tx.refunds.filter((r) => r.status === 'SUCCEEDED');
    const remaining = new Decimal(tx.amount).sub(
      succeeded.reduce((s, r) => s.add(r.amount), new Decimal(0)),
    );
    const amount = dto.amount ?? round2(Number(remaining));
    if (amount <= 0) {
      throw new ConflictException({ type: 'ALREADY_REFUNDED', message: 'No queda saldo por reembolsar' });
    }

    let refund;
    try {
      refund = await this.refunds.createRefund({
        transactionId: paymentId,
        amount,
        reason: dto.reason ?? `Reembolso administrativo (${adminId})`,
        // Same payment + same refund count → duplicate click, not a new refund.
        idempotencyKey: `admin-refund:${paymentId}:${succeeded.length}:${amount}`,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({ type: 'REFUND_IN_PROGRESS', message: 'Ya hay un reembolso en curso para este pago' });
      }
      throw error;
    }

    if (refund.status !== 'SUCCEEDED') {
      throw new BadGatewayException({
        type: 'REFUND_FAILED',
        message: `El gateway rechazó el reembolso: ${refund.reason ?? 'error desconocido'}`,
      });
    }

    this.logger.log(`Admin ${adminId} refunded $${amount} of payment ${paymentId}`);
    return {
      ...(await this.get(paymentId)),
      refund: {
        id: refund.id,
        amount: Number(refund.amount),
        status: refund.status,
        gatewayRefundRef: refund.gatewayRefundRef,
        createdAt: refund.createdAt,
      },
    };
  }

  /**
   * Revenue per local period (America/Guayaquil). Gross = completed charges /
   * captures by payment date; refunds by refund date; net = gross - refunds.
   */
  async revenue(q: RevenueQuery) {
    const groupBy = q.groupBy ?? 'day';
    const to = q.to ?? new Date().toLocaleDateString('en-CA', { timeZone: BUSINESS_TZ });
    const from = q.from ?? shiftDays(to, -30);
    if (from > to) throw new BadRequestException('`from` must be on or before `to`');
    if (Date.parse(to) - Date.parse(from) > 366 * 86_400_000) {
      throw new BadRequestException('Range too large (max 366 days)');
    }

    const step = `1 ${groupBy}`;
    const localDate = (col: string) =>
      Prisma.raw(`((${col} AT TIME ZONE 'UTC') AT TIME ZONE '${BUSINESS_TZ}')`);

    const rows = await this.prisma.$queryRaw<
      Array<{
        period: string;
        gross: Decimal;
        transactions: bigint;
        bookings: bigint;
        private_rides: bigint;
        refunded: Decimal;
        refund_count: bigint;
        platform_fee: Decimal;
        driver_earnings: Decimal;
      }>
    >`
      WITH buckets AS (
        SELECT generate_series(
                 date_trunc(${groupBy}, ${from}::date::timestamp),
                 date_trunc(${groupBy}, ${to}::date::timestamp),
                 ${step}::interval)::date AS period
      ),
      tx AS (
        SELECT date_trunc(${groupBy}, ${localDate('created_at')})::date AS period,
               SUM(amount) AS gross,
               COUNT(*) AS transactions,
               COUNT(DISTINCT booking_id) AS bookings,
               COUNT(DISTINCT metadata->>'dispatchRequestId') AS private_rides
          FROM transactions
         WHERE deleted_at IS NULL
           AND type IN ('CHARGE', 'PRE_AUTHORIZATION')
           AND status IN ('SUCCEEDED', 'REVERSED')
           AND ${localDate('created_at')}::date BETWEEN ${from}::date AND ${to}::date
         GROUP BY 1
      ),
      rf AS (
        SELECT date_trunc(${groupBy}, ${localDate('created_at')})::date AS period,
               SUM(amount) AS refunded,
               COUNT(*) AS refund_count
          FROM refunds
         WHERE status = 'SUCCEEDED'
           AND ${localDate('created_at')}::date BETWEEN ${from}::date AND ${to}::date
         GROUP BY 1
      ),
      de AS (
        SELECT date_trunc(${groupBy}, ${localDate('earned_at')})::date AS period,
               SUM(platform_amount) AS platform_fee,
               SUM(driver_amount) FILTER (WHERE type NOT IN ('CASH_COLLECTED', 'COMMISSION_PAYMENT')) AS driver_earnings
          FROM driver_earnings
         WHERE ${localDate('earned_at')}::date BETWEEN ${from}::date AND ${to}::date
         GROUP BY 1
      )
      SELECT to_char(b.period, 'YYYY-MM-DD') AS period,
             COALESCE(tx.gross, 0) AS gross,
             COALESCE(tx.transactions, 0) AS transactions,
             COALESCE(tx.bookings, 0) AS bookings,
             COALESCE(tx.private_rides, 0) AS private_rides,
             COALESCE(rf.refunded, 0) AS refunded,
             COALESCE(rf.refund_count, 0) AS refund_count,
             COALESCE(de.platform_fee, 0) AS platform_fee,
             COALESCE(de.driver_earnings, 0) AS driver_earnings
        FROM buckets b
        LEFT JOIN tx ON tx.period = b.period
        LEFT JOIN rf ON rf.period = b.period
        LEFT JOIN de ON de.period = b.period
       ORDER BY b.period`;

    const data = rows.map((r) => {
      const gross = Number(r.gross);
      const refunds = Number(r.refunded);
      const bookings = Number(r.bookings);
      const privateRides = Number(r.private_rides);
      return {
        period: r.period,
        revenue: round2(gross - refunds),
        grossRevenue: round2(gross),
        refunds: round2(refunds),
        refundCount: Number(r.refund_count),
        transactions: Number(r.transactions),
        trips: bookings + privateRides,
        bookings,
        privateRides,
        platformFee: round2(Number(r.platform_fee)),
        driverEarnings: round2(Number(r.driver_earnings)),
      };
    });

    const sum = (k: keyof (typeof data)[number]) =>
      round2(data.reduce((s, d) => s + Number(d[k]), 0));

    return {
      data,
      from,
      to,
      groupBy,
      currency: 'USD',
      timezone: BUSINESS_TZ,
      totals: {
        revenue: sum('revenue'),
        grossRevenue: sum('grossRevenue'),
        refunds: sum('refunds'),
        refundCount: sum('refundCount'),
        transactions: sum('transactions'),
        trips: sum('trips'),
        bookings: sum('bookings'),
        privateRides: sum('privateRides'),
        platformFee: sum('platformFee'),
        driverEarnings: sum('driverEarnings'),
      },
    };
  }
}

function toAdminView(tx: TxWithRefunds): AdminPaymentView {
  const succeeded = tx.refunds
    .filter((r) => r.status === 'SUCCEEDED')
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const refundedAmount = succeeded.reduce((s, r) => s + Number(r.amount), 0);
  const meta =
    tx.metadata && typeof tx.metadata === 'object' && !Array.isArray(tx.metadata)
      ? (tx.metadata as Record<string, unknown>)
      : {};
  const status =
    (Object.entries(STATUS_FILTER).find(([, raw]) => raw.includes(tx.status))?.[0] as
      | AdminPaymentView['status']
      | undefined) ?? 'PENDING';

  return {
    id: tx.id,
    bookingId: tx.bookingId,
    dispatchRequestId:
      typeof meta.dispatchRequestId === 'string' ? meta.dispatchRequestId : null,
    userId: tx.userId,
    driverId: tx.driverId,
    type: tx.type,
    amount: Number(tx.amount),
    refundedAmount: round2(refundedAmount),
    currency: tx.currency,
    method: tx.gateway === 'CASH' ? 'CASH' : tx.gateway === 'TRANSFER' ? 'TRANSFER' : 'CARD',
    status,
    rawStatus: tx.status,
    transferReference: asString(meta.transferReference),
    receiptUrl: null,
    receiptType: null,
    reviewedAt: asString(meta.reviewedAt),
    rejectionReason: asString(meta.rejectionReason),
    manualRefundDue: typeof meta.manualRefundDue === 'number' ? meta.manualRefundDue : null,
    gateway: tx.gateway,
    gatewayRef: tx.gatewayRef,
    createdAt: tx.createdAt,
    updatedAt: tx.updatedAt,
    refundedAt: succeeded[0]?.createdAt ?? null,
    refundReason: succeeded[0]?.reason ?? null,
  };
}

function asMeta(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function asString(v: unknown): string | null {
  return typeof v === 'string' && v ? v : null;
}

function alreadyReviewed() {
  return new ConflictException({
    type: 'TRANSFER_ALREADY_REVIEWED',
    message: 'Esta transferencia ya fue revisada',
  });
}

function toDate(value: string, edge: 'start' | 'end'): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(
      `${value}T${edge === 'start' ? '00:00:00.000' : '23:59:59.999'}${LOCAL_OFFSET}`,
    );
  }
  return new Date(value);
}

function shiftDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
