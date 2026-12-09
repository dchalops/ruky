import { Module } from '@nestjs/common';
import { APP_GUARD, APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { PassportModule } from '@nestjs/passport';
import { AppConfigModule } from './config/config.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { AppValidationPipe } from './common/pipes/validation.pipe';
import { JwtStrategy } from './common/strategies/jwt.strategy';
import { RoutesModule } from './modules/routes/routes.module';
import { StopsModule } from './modules/stops/stops.module';
import { SchedulesModule } from './modules/schedules/schedules.module';
import { VehiclesModule } from './modules/vehicles/vehicles.module';
import { PricingRulesModule } from './modules/pricing-rules/pricing-rules.module';
import { ServiceCategoriesModule } from './modules/service-categories/service-categories.module';
import { SurgeZonesModule } from './modules/surge-zones/surge-zones.module';
import { OperatingZonesModule } from './modules/operating-zones/operating-zones.module';
import { HolidaysModule } from './modules/holidays/holidays.module';
import { SystemParametersModule } from './modules/system-parameters/system-parameters.module';
import { UploadsModule } from './modules/uploads/uploads.module';
import { PicoPlacaModule } from './modules/pico-placa/pico-placa.module';
import { InternalModule } from './modules/internal/internal.module';
import { AdsModule } from './modules/ads/ads.module';

@Module({
  imports: [
    AdsModule,
    AppConfigModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    RoutesModule,
    StopsModule,
    SchedulesModule,
    VehiclesModule,
    PricingRulesModule,
    ServiceCategoriesModule,
    SurgeZonesModule,
    OperatingZonesModule,
    HolidaysModule,
    SystemParametersModule,
    UploadsModule,
    PicoPlacaModule,
    InternalModule,
  ],
  providers: [
    JwtStrategy,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_PIPE, useClass: AppValidationPipe },
  ],
})
export class AppModule {}
