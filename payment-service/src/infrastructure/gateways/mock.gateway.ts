import { Injectable, Logger } from '@nestjs/common';
import { v4 as uuid } from 'uuid';
import {
  IPaymentGateway,
  ChargeResult,
  RefundResult,
  PayoutResult,
  SavedPaymentMethod,
  SetupSession,
} from './payment-gateway.interface';

/**
 * In-memory gateway used when STRIPE_SECRET_KEY is empty (tests / offline dev).
 * A setup session immediately "completes" by attaching a test Visa card.
 */
@Injectable()
export class MockPaymentGateway implements IPaymentGateway {
  readonly name = 'MOCK' as const;
  private readonly logger = new Logger(MockPaymentGateway.name);
  public readonly charges: Array<{ amount: number; ref: string }> = [];
  public readonly refunds: Array<{ amount: number; ref: string }> = [];
  public readonly payouts: Array<{ amount: number; ref: string }> = [];
  /** customerId → saved cards */
  public readonly methods = new Map<string, SavedPaymentMethod[]>();
  public readonly defaults = new Map<string, string>();

  isConfigured(): boolean {
    return true;
  }

  async charge(params: {
    amount: number;
    currency: string;
    idempotencyKey?: string;
  }): Promise<ChargeResult> {
    const ref = `mock_pi_${uuid()}`;
    this.charges.push({ amount: params.amount, ref });
    this.logger.debug(`[MOCK CHARGE] $${params.amount} → ${ref}`);
    return { gatewayRef: ref, status: 'SUCCEEDED' };
  }

  async refund(params: {
    gatewayRef: string;
    amount: number;
    idempotencyKey?: string;
  }): Promise<RefundResult> {
    const ref = `mock_re_${uuid()}`;
    this.refunds.push({ amount: params.amount, ref });
    this.logger.debug(`[MOCK REFUND] $${params.amount} → ${ref}`);
    return { gatewayRefundRef: ref, status: 'SUCCEEDED' };
  }

  async payout(params: {
    amount: number;
    currency: string;
    destination: string;
    idempotencyKey?: string;
  }): Promise<PayoutResult> {
    const ref = `mock_tr_${uuid()}`;
    this.payouts.push({ amount: params.amount, ref });
    this.logger.debug(`[MOCK PAYOUT] $${params.amount} → ${ref}`);
    return { gatewayRef: ref, status: 'SUCCEEDED' };
  }

  verifyWebhookSignature(payload: string | Buffer): unknown {
    return JSON.parse(typeof payload === 'string' ? payload : payload.toString());
  }

  async createCustomer(): Promise<string> {
    return `mock_cus_${uuid().slice(0, 12)}`;
  }

  async createSetupSession(params: { customerId: string }): Promise<SetupSession> {
    const sessionId = `mock_cs_${uuid().slice(0, 12)}`;
    const list = this.methods.get(params.customerId) ?? [];
    list.push({
      id: `mock_pm_${uuid().slice(0, 12)}`,
      type: 'card',
      brand: 'visa',
      last4: '4242',
      expMonth: 12,
      expYear: new Date().getFullYear() + 3,
    });
    this.methods.set(params.customerId, list);
    return {
      url: `https://checkout.stripe.com/mock/setup/${sessionId}`,
      sessionId,
      expiresAt: null,
    };
  }

  async listPaymentMethods(customerId: string): Promise<SavedPaymentMethod[]> {
    return [...(this.methods.get(customerId) ?? [])];
  }

  async getPaymentMethodCustomer(paymentMethodId: string): Promise<string | null> {
    for (const [customerId, list] of this.methods) {
      if (list.some((m) => m.id === paymentMethodId)) return customerId;
    }
    return null;
  }

  async detachPaymentMethod(paymentMethodId: string): Promise<void> {
    for (const [customerId, list] of this.methods) {
      this.methods.set(
        customerId,
        list.filter((m) => m.id !== paymentMethodId),
      );
    }
  }

  async setDefaultPaymentMethod(customerId: string, paymentMethodId: string): Promise<void> {
    this.defaults.set(customerId, paymentMethodId);
  }

  clear(): void {
    this.charges.length = 0;
    this.refunds.length = 0;
    this.payouts.length = 0;
    this.methods.clear();
    this.defaults.clear();
  }
}
