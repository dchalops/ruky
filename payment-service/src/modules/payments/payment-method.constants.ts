/**
 * Well-known payment-method id for cash. It is listed for every passenger by
 * GET /payments/methods and accepted wherever a payment-method UUID is
 * expected (booking-service `paymentMethodId`, dispatch-service
 * `payment_method_id`). Cash is collected by the driver at the end of the trip.
 */
export const CASH_PAYMENT_METHOD_ID = 'ca540000-0000-4000-8000-000000000000';

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Gateway payment-method ids (Stripe pm_/card_, mock gateway mock_pm_). */
export const GATEWAY_PM_RE = /^(pm|card|mock_pm)_[A-Za-z0-9_]+$/;

export function isCashMethod(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.toLowerCase() === CASH_PAYMENT_METHOD_ID;
}

/** Idempotency key of the shared-route booking payment (one per booking). */
export function bookingPaymentKey(bookingId: string): string {
  return `booking:${bookingId}`;
}

/**
 * Transaction statuses used by the booking payment saga, on top of the
 * gateway ones (PROCESSING, SUCCEEDED, FAILED, REVERSED, ...):
 * - PENDING_COLLECTION: cash booking confirmed; the driver collects the fare.
 * - CANCELLED: booking cancelled before it was paid (cash, or the placeholder
 *   that blocks a late `booking.created` charge).
 */
export const TX_PENDING_COLLECTION = 'PENDING_COLLECTION';
export const TX_CANCELLED = 'CANCELLED';

/**
 * Well-known payment-method id for a bank transfer (shared-route bookings
 * only). The passenger sends the transfer number and/or an uploaded receipt;
 * the booking is confirmed at once and staff verify the transfer later
 * (approve → SUCCEEDED, reject → REJECTED and the booking is cancelled).
 */
export const TRANSFER_PAYMENT_METHOD_ID = '7a540000-0000-4000-8000-000000000000';

export function isTransferMethod(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.toLowerCase() === TRANSFER_PAYMENT_METHOD_ID;
}

/** Transfer statuses: awaiting staff review, and rejected by staff. */
export const TX_PENDING_VERIFICATION = 'PENDING_VERIFICATION';
export const TX_REJECTED = 'REJECTED';

/**
 * Well-known payment-method id for the passenger wallet ("saldo a favor").
 * Listed only when the balance is positive; it must cover the whole fare.
 * Shared-route bookings only (a private ride naming it is paid like cash).
 */
export const WALLET_PAYMENT_METHOD_ID = '5a1d0000-0000-4000-8000-000000000000';

export function isWalletMethod(id: string | null | undefined): boolean {
  return typeof id === 'string' && id.toLowerCase() === WALLET_PAYMENT_METHOD_ID;
}
