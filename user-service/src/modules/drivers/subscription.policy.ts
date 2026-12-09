/**
 * Driver app access = monthly subscription paid for the current month AND no
 * administrative block. Months are "YYYY-MM" in Quito time (UTC-5).
 */

export const BLOCK_REASONS = ['PAYMENT_PENDING', 'ADMINISTRATIVE', 'OTHER'] as const;
export type BlockReason = (typeof BLOCK_REASONS)[number];

export const PAYMENT_METHODS = ['CASH', 'TRANSFER', 'CARD', 'OTHER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export type AccessReason = 'SUBSCRIPTION_UNPAID' | 'COMMISSION_DEBT' | BlockReason;

export interface DriverAccess {
  enabled: boolean;
  reason: AccessReason | null;
  message: string | null;
}

const MONTHS_ES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

/** Default message per block reason (the admin can edit it). */
export const DEFAULT_BLOCK_MESSAGES: Record<BlockReason, string> = {
  PAYMENT_PENDING:
    'Tu cuenta está bloqueada por falta de pago de la suscripción mensual. Acércate a la administración para regularizarla.',
  ADMINISTRATIVE:
    'Tu cuenta está bloqueada por un inconveniente administrativo. Comunícate con la administración de Ruky.',
  OTHER: 'Tu cuenta está bloqueada. Comunícate con la administración de Ruky.',
};

/** Current month "YYYY-MM" in Quito (UTC-5, no DST). */
export function currentPeriod(now: Date = new Date()): string {
  const quito = new Date(now.getTime() - 5 * 60 * 60 * 1000);
  return `${quito.getUTCFullYear()}-${String(quito.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** "2026-11" → "2026-12" (n months later). */
export function addMonths(period: string, n: number): string {
  const [y, m] = period.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, '0')}`;
}

/** "2026-11" → "noviembre 2026". */
export function periodLabel(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return `${MONTHS_ES[m - 1]} ${y}`;
}

export function isSubscriptionActive(paidThrough: string | null | undefined, now: Date = new Date()): boolean {
  return !!paidThrough && paidThrough >= currentPeriod(now);
}

/** First month a new payment covers: the current month or the one after the last paid. */
export function nextUnpaidPeriod(paidThrough: string | null | undefined, now: Date = new Date()): string {
  const current = currentPeriod(now);
  if (!paidThrough || paidThrough < current) return current;
  return addMonths(paidThrough, 1);
}

/** Promotion free days still running. */
export function hasBonusDays(bonusUntil: Date | null | undefined, now: Date = new Date()): boolean {
  return !!bonusUntil && bonusUntil.getTime() > now.getTime();
}

/**
 * How Ruky charges a driver — one or the other, never both:
 *  - SUBSCRIPTION: monthly fee (the app is disabled while unpaid), no commission;
 *  - COMMISSION: platform share of every trip, no monthly fee.
 */
export const BILLING_MODES = ['SUBSCRIPTION', 'COMMISSION'] as const;
export type BillingMode = (typeof BILLING_MODES)[number];

export function isBillingMode(v: unknown): v is BillingMode {
  return (BILLING_MODES as readonly unknown[]).includes(v);
}

export function computeAccess(
  profile: {
    subscriptionPaidThrough?: string | null;
    subscriptionBonusUntil?: Date | null;
    blockReason?: string | null;
    blockMessage?: string | null;
  },
  monthlyFee: number,
  now: Date = new Date(),
  mode: BillingMode = 'SUBSCRIPTION',
): DriverAccess {
  if (profile.blockReason) {
    const reason = (BLOCK_REASONS as readonly string[]).includes(profile.blockReason)
      ? (profile.blockReason as BlockReason)
      : 'OTHER';
    return {
      enabled: false,
      reason,
      message: profile.blockMessage?.trim() || DEFAULT_BLOCK_MESSAGES[reason],
    };
  }
  if (
    mode === 'SUBSCRIPTION' &&
    !isSubscriptionActive(profile.subscriptionPaidThrough, now) &&
    !hasBonusDays(profile.subscriptionBonusUntil, now)
  ) {
    const month = periodLabel(currentPeriod(now));
    return {
      enabled: false,
      reason: 'SUBSCRIPTION_UNPAID',
      message:
        `Tu suscripción mensual de $${monthlyFee.toFixed(2)} de ${month} no está pagada. ` +
        'Acércate a la administración para pagarla y habilitar la aplicación.',
    };
  }
  return { enabled: true, reason: null, message: null };
}
