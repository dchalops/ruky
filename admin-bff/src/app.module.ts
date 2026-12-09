import { Module } from '@nestjs/common';
import { APP_GUARD, APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { PassportModule } from '@nestjs/passport';
import { AppConfigModule } from './config/config.module';
import { JwtStrategy } from './common/strategies/jwt.strategy';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { AppValidationPipe } from './common/pipes/validation.pipe';
import { RedisService } from './infrastructure/redis/redis.service';
import { CircuitBreakerService } from './infrastructure/circuit-breaker/circuit-breaker.service';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { AdminReportsModule } from './modules/reports/reports.module';
import { ExportsModule } from './modules/exports/exports.module';
import { DispatchModule } from './modules/dispatch/dispatch.module';
import { UsersModule } from './modules/users/users.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { SupportModule } from './modules/support/support.module';
import { DriversModule } from './modules/drivers/drivers.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { GatewayModule } from './modules/gateway/gateway.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { AnnouncementsModule } from './modules/announcements/announcements.module';
import { MetricsController } from './modules/dashboard/metrics.controller';

@Module({
  imports: [
    AppConfigModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    DashboardModule,
    AdminReportsModule,
    ExportsModule,
    DispatchModule,
    UsersModule,
    BookingsModule,
    SupportModule,
    DriversModule,
    PaymentsModule,
    PricingModule,
    AnnouncementsModule,
    // Wildcard pass-through: keep LAST so it never shadows real routes
    GatewayModule,
  ],
  controllers: [MetricsController],
  providers: [
    RedisService,
    CircuitBreakerService,
    JwtStrategy,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_PIPE, useClass: AppValidationPipe },
  ],
})
export class AppModule {}
