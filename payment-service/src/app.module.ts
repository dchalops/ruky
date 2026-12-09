import { Module } from '@nestjs/common';
import { APP_GUARD, APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { PassportModule } from '@nestjs/passport';
import { AppConfigModule } from './config/config.module';
import { JwtStrategy } from './common/strategies/jwt.strategy';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { IdempotencyInterceptor } from './common/interceptors/idempotency.interceptor';
import { AppValidationPipe } from './common/pipes/validation.pipe';
import { PrismaService } from './infrastructure/prisma/prisma.service';
import { RedisService } from './infrastructure/redis/redis.service';
import { RabbitMQService } from './infrastructure/rabbitmq/rabbitmq.service';
import { PaymentsModule } from './modules/payments/payments.module';
import { RefundsModule } from './modules/refunds/refunds.module';
import { WebhooksModule } from './modules/webhooks/webhooks.module';
import { PayoutsModule } from './modules/payouts/payouts.module';
import { OutboxModule } from './modules/outbox/outbox.module';
import { ConsumersModule } from './modules/consumers/consumers.module';
import { EarningsModule } from './modules/earnings/earnings.module';
import { CommissionsModule } from './modules/earnings/commissions.module';
import { TipsModule } from './modules/earnings/tips.module';
import { AdminModule } from './modules/admin/admin.module';
import { PromotionsModule } from './modules/promotions/promotions.module';

@Module({
  imports: [
    PromotionsModule,
    AppConfigModule,
    // Registers the 'jwt' strategy used by JwtAuthGuard (missing before: every
    // authenticated route answered 500 "Unknown authentication strategy").
    PassportModule.register({ defaultStrategy: 'jwt' }),
    PaymentsModule,
    RefundsModule,
    WebhooksModule,
    PayoutsModule,
    OutboxModule,
    ConsumersModule,
    EarningsModule,
    CommissionsModule,
    TipsModule,
    AdminModule,
  ],
  providers: [
    PrismaService,
    RedisService,
    RabbitMQService,
    JwtStrategy,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    { provide: APP_PIPE, useClass: AppValidationPipe },
  ],
  exports: [PrismaService, RedisService, RabbitMQService],
})
export class AppModule {}
