export interface ChargeResult {
  gatewayRef: string;
  status: 'SUCCEEDED' | 'FAILED';
  metadata?: Record<string, unknown>;
}

export interface RefundResult {
  gatewayRefundRef: string;
  status: 'SUCCEEDED' | 'FAILED';
  /** Gateway error message when status is FAILED. */
  error?: string;
}

export interface PayoutResult {
  gatewayRef: string;
  status: 'SUCCEEDED' | 'FAILED';
  error?: string;
}

/** A card saved on the gateway customer. */
export interface SavedPaymentMethod {
  id: string;
  type: string;
  brand: string;
  last4: string;
  expMonth: number | null;
  expYear: number | null;
}

export interface SetupSession {
  url: string;
  sessionId: string;
  expiresAt: string | null;
}

/** The gateway is not configured (e.g. dummy STRIPE_SECRET_KEY) or unreachable. */
export class PaymentGatewayUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymentGatewayUnavailableError';
  }
}

/** The gateway rejected the request (unknown payment method, card declined, ...). */
export class PaymentGatewayRequestError extends Error {
  constructor(
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'PaymentGatewayRequestError';
  }
}

export interface IPaymentGateway {
  readonly name: 'STRIPE' | 'MOCK';

  /** False when credentials are missing/dummy; calls then fail fast with a clear error. */
  isConfigured(): boolean;

  charge(params: {
    amount: number;
    currency: string;
    customerId?: string;
    paymentMethodId?: string;
    description?: string;
    idempotencyKey?: string;
    metadata?: Record<string, string>;
  }): Promise<ChargeResult>;

  refund(params: {
    gatewayRef: string;
    amount: number;
    reason?: string;
    idempotencyKey?: string;
  }): Promise<RefundResult>;

  payout(params: {
    amount: number;
    currency: string;
    destination: string;
    description?: string;
    idempotencyKey?: string;
  }): Promise<PayoutResult>;

  verifyWebhookSignature(payload: string | Buffer, signature: string): unknown;

  // ── Saved payment methods (throw PaymentGateway*Error on failure) ──

  createCustomer(params: { userId: string; email?: string }): Promise<string>;

  /** Hosted page (Stripe Checkout, mode=setup → SetupIntent) to add a card. */
  createSetupSession(params: {
    customerId: string;
    userId: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<SetupSession>;

  listPaymentMethods(customerId: string): Promise<SavedPaymentMethod[]>;

  /** Customer id the payment method is attached to (null if none / unknown). */
  getPaymentMethodCustomer(paymentMethodId: string): Promise<string | null>;

  detachPaymentMethod(paymentMethodId: string): Promise<void>;

  setDefaultPaymentMethod(customerId: string, paymentMethodId: string): Promise<void>;
}

export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');
