import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PAYMENT_GATEWAY } from '../../infrastructure/gateways/payment-gateway.interface';
import { StripeGateway } from '../../infrastructure/gateways/stripe.gateway';
import { MockPaymentGateway } from '../../infrastructure/gateways/mock.gateway';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';

@Module({
  imports: [ConfigModule],
  controllers: [WebhooksController],
  providers: [
    PrismaService,
    WebhooksService,
    {
      provide: PAYMENT_GATEWAY,
      useFactory: (config: ConfigService) => {
        return config.get<string>('STRIPE_SECRET_KEY')
          ? new StripeGateway(config)
          : new MockPaymentGateway();
      },
      inject: [ConfigService],
    },
  ],
})
export class WebhooksModule {}
