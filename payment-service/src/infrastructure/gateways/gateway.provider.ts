import { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PAYMENT_GATEWAY } from './payment-gateway.interface';
import { StripeGateway } from './stripe.gateway';
import { MockPaymentGateway } from './mock.gateway';

/**
 * Stripe when STRIPE_SECRET_KEY is set (a dummy key yields a Stripe gateway
 * that fails fast with a clear "not configured" error), mock otherwise.
 */
export const paymentGatewayProvider: Provider = {
  provide: PAYMENT_GATEWAY,
  useFactory: (config: ConfigService) =>
    config.get<string>('STRIPE_SECRET_KEY')
      ? new StripeGateway(config)
      : new MockPaymentGateway(),
  inject: [ConfigService],
};
