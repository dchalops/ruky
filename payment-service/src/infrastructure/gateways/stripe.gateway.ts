import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';
import {
  IPaymentGateway,
  ChargeResult,
  RefundResult,
  PayoutResult,
  SavedPaymentMethod,
  SetupSession,
  PaymentGatewayRequestError,
  PaymentGatewayUnavailableError,
} from './payment-gateway.interface';

/** Real Stripe secret/restricted keys look like sk_test_<24+ chars>. */
const STRIPE_KEY_RE = /^(sk|rk)_(test|live)_[A-Za-z0-9]{16,}$/;

const NOT_CONFIGURED =
  'Stripe no está configurado: STRIPE_SECRET_KEY falta o es un valor de prueba (dummy). ' +
  'Configura una clave sk_test_/sk_live_ válida para habilitar pagos con tarjeta.';

@Injectable()
export class StripeGateway implements IPaymentGateway {
  readonly name = 'STRIPE' as const;
  private readonly logger = new Logger(StripeGateway.name);
  private readonly stripe: Stripe;
  private readonly webhookSecret: string;
  private readonly configured: boolean;

  constructor(private readonly config: ConfigService) {
    const key = this.config.getOrThrow<string>('STRIPE_SECRET_KEY');
    this.configured = STRIPE_KEY_RE.test(key);
    this.stripe = new Stripe(key, {
      apiVersion: '2023-10-16', // version pinned by the installed stripe@14 SDK types
      timeout: 10_000,
      maxNetworkRetries: 1,
    });
    this.webhookSecret = this.config.get<string>('STRIPE_WEBHOOK_SECRET') ?? '';
    if (!this.configured) {
      this.logger.warn(NOT_CONFIGURED);
    }
  }

  isConfigured(): boolean {
    return this.configured;
  }

  async charge(params: {
    amount: number;
    currency: string;
    customerId?: string;
    paymentMethodId?: string;
    description?: string;
    idempotencyKey?: string;
    metadata?: Record<string, string>;
  }): Promise<ChargeResult> {
    if (!this.configured) {
      return { gatewayRef: '', status: 'FAILED', metadata: { error: NOT_CONFIGURED } };
    }
    try {
      const paymentIntent = await this.stripe.paymentIntents.create(
        {
          amount: Math.round(params.amount * 100),
          currency: params.currency.toLowerCase(),
          customer: params.customerId,
          payment_method: params.paymentMethodId,
          description: params.description,
          metadata: params.metadata,
          confirm: true,
          // Saved cards are charged without the customer present.
          ...(params.customerId && params.paymentMethodId ? { off_session: true } : {}),
          automatic_payment_methods: {
            enabled: true,
            allow_redirects: 'never',
          },
        },
        {
          idempotencyKey: params.idempotencyKey,
        },
      );

      this.logger.log(`Stripe charge created: ${paymentIntent.id}`);
      return {
        gatewayRef: paymentIntent.id,
        status:
          paymentIntent.status === 'succeeded' ? 'SUCCEEDED' : 'FAILED',
        metadata: { stripeStatus: paymentIntent.status },
      };
    } catch (error) {
      this.logger.error('Stripe charge failed', error);
      return {
        gatewayRef: '',
        status: 'FAILED',
        metadata: {
          error: error instanceof Error ? error.message : 'Unknown error',
        },
      };
    }
  }

  async refund(params: {
    gatewayRef: string;
    amount: number;
    reason?: string;
    idempotencyKey?: string;
  }): Promise<RefundResult> {
    if (!this.configured) {
      return { gatewayRefundRef: '', status: 'FAILED', error: NOT_CONFIGURED };
    }
    try {
      const refund = await this.stripe.refunds.create(
        {
          payment_intent: params.gatewayRef,
          amount: Math.round(params.amount * 100),
          reason: 'requested_by_customer',
        },
        {
          idempotencyKey: params.idempotencyKey,
        },
      );

      this.logger.log(`Stripe refund created: ${refund.id}`);
      return {
        gatewayRefundRef: refund.id,
        // Card refunds are usually 'pending' first and settle asynchronously.
        status:
          refund.status === 'succeeded' || refund.status === 'pending'
            ? 'SUCCEEDED'
            : 'FAILED',
      };
    } catch (error) {
      this.logger.error('Stripe refund failed', error);
      return {
        gatewayRefundRef: '',
        status: 'FAILED',
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  async payout(params: {
    amount: number;
    currency: string;
    destination: string;
    description?: string;
    idempotencyKey?: string;
  }): Promise<PayoutResult> {
    if (!this.configured) {
      return { gatewayRef: '', status: 'FAILED', error: NOT_CONFIGURED };
    }
    try {
      const transfer = await this.stripe.transfers.create(
        {
          amount: Math.round(params.amount * 100),
          currency: params.currency.toLowerCase(),
          destination: params.destination,
          description: params.description,
        },
        {
          idempotencyKey: params.idempotencyKey,
        },
      );

      this.logger.log(`Stripe payout/transfer created: ${transfer.id}`);
      return { gatewayRef: transfer.id, status: 'SUCCEEDED' };
    } catch (error) {
      this.logger.error('Stripe payout failed', error);
      return {
        gatewayRef: '',
        status: 'FAILED',
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  verifyWebhookSignature(
    payload: string | Buffer,
    signature: string,
  ): Stripe.Event {
    return this.stripe.webhooks.constructEvent(
      payload,
      signature,
      this.webhookSecret,
    );
  }

  // ── Saved payment methods ────────────────────────────────────────────

  async createCustomer(params: { userId: string; email?: string }): Promise<string> {
    return this.call('create customer', async () => {
      const customer = await this.stripe.customers.create(
        { email: params.email, metadata: { userId: params.userId } },
        { idempotencyKey: `customer:${params.userId}` },
      );
      return customer.id;
    });
  }

  async createSetupSession(params: {
    customerId: string;
    userId: string;
    successUrl: string;
    cancelUrl: string;
  }): Promise<SetupSession> {
    return this.call('create setup session', async () => {
      const session = await this.stripe.checkout.sessions.create({
        mode: 'setup',
        customer: params.customerId,
        payment_method_types: ['card'],
        success_url: params.successUrl,
        cancel_url: params.cancelUrl,
        metadata: { userId: params.userId },
        setup_intent_data: { metadata: { userId: params.userId } },
      });
      if (!session.url) {
        throw new PaymentGatewayRequestError('Stripe did not return a checkout URL');
      }
      return {
        url: session.url,
        sessionId: session.id,
        expiresAt: session.expires_at
          ? new Date(session.expires_at * 1000).toISOString()
          : null,
      };
    });
  }

  async listPaymentMethods(customerId: string): Promise<SavedPaymentMethod[]> {
    return this.call('list payment methods', async () => {
      const list = await this.stripe.paymentMethods.list({
        customer: customerId,
        type: 'card',
        limit: 20,
      });
      return list.data.map((pm) => ({
        id: pm.id,
        type: pm.type,
        brand: pm.card?.brand ?? 'unknown',
        last4: pm.card?.last4 ?? '0000',
        expMonth: pm.card?.exp_month ?? null,
        expYear: pm.card?.exp_year ?? null,
      }));
    });
  }

  async getPaymentMethodCustomer(paymentMethodId: string): Promise<string | null> {
    return this.call('retrieve payment method', async () => {
      try {
        const pm = await this.stripe.paymentMethods.retrieve(paymentMethodId);
        return typeof pm.customer === 'string' ? pm.customer : pm.customer?.id ?? null;
      } catch (error) {
        if (error instanceof Stripe.errors.StripeInvalidRequestError && error.code === 'resource_missing') {
          return null;
        }
        throw error;
      }
    });
  }

  async detachPaymentMethod(paymentMethodId: string): Promise<void> {
    await this.call('detach payment method', async () => {
      await this.stripe.paymentMethods.detach(paymentMethodId);
    });
  }

  async setDefaultPaymentMethod(customerId: string, paymentMethodId: string): Promise<void> {
    await this.call('set default payment method', async () => {
      await this.stripe.customers.update(customerId, {
        invoice_settings: { default_payment_method: paymentMethodId },
      });
    });
  }

  /** Fails fast when unconfigured and maps Stripe errors to gateway errors. */
  private async call<T>(what: string, fn: () => Promise<T>): Promise<T> {
    if (!this.configured) {
      throw new PaymentGatewayUnavailableError(NOT_CONFIGURED);
    }
    try {
      return await fn();
    } catch (error) {
      if (
        error instanceof PaymentGatewayRequestError ||
        error instanceof PaymentGatewayUnavailableError
      ) {
        throw error;
      }
      if (
        error instanceof Stripe.errors.StripeAuthenticationError ||
        error instanceof Stripe.errors.StripePermissionError
      ) {
        throw new PaymentGatewayUnavailableError(
          `Stripe rechazó las credenciales (${what}): ${error.message}`,
        );
      }
      if (
        error instanceof Stripe.errors.StripeConnectionError ||
        error instanceof Stripe.errors.StripeAPIError ||
        error instanceof Stripe.errors.StripeRateLimitError
      ) {
        throw new PaymentGatewayUnavailableError(
          `Stripe no disponible (${what}): ${error.message}`,
        );
      }
      if (error instanceof Stripe.errors.StripeError) {
        throw new PaymentGatewayRequestError(error.message, error.code);
      }
      this.logger.error(`Stripe ${what} failed`, error);
      throw new PaymentGatewayUnavailableError(
        `Error inesperado de Stripe (${what})`,
      );
    }
  }
}
