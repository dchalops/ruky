import { Module } from '@nestjs/common';
import { APP_GUARD, APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { AppConfigModule } from './config/config.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { JwtStrategy } from './common/strategies/jwt.strategy';
import { RolesGuard } from './common/guards/roles.guard';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { AppValidationPipe } from './common/pipes/validation.pipe';
import { PrismaService } from './infrastructure/prisma/prisma.service';
import { RedisService } from './infrastructure/redis/redis.service';
import { RabbitMQService } from './infrastructure/rabbitmq/rabbitmq.service';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { BroadcastsModule } from './modules/broadcasts/broadcasts.module';
import { TemplatesModule } from './modules/templates/templates.module';
import { ConsumersModule } from './modules/consumers/consumers.module';
import { QueueModule } from './modules/queue/queue.module';
import { DevicesModule } from './modules/devices/devices.module';
import { ChatModule } from './modules/chat/chat.module';

@Module({
  imports: [
    ChatModule,
    AppConfigModule,
    // Registers the 'jwt' passport strategy used by JwtAuthGuard (it was never
    // registered, so every authenticated route answered 500).
    PassportModule.register({ defaultStrategy: 'jwt' }),
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: new URL(config.getOrThrow<string>('REDIS_URL')).hostname,
          port: parseInt(new URL(config.getOrThrow<string>('REDIS_URL')).port || '6379', 10),
        },
      }),
    }),
    NotificationsModule,
    BroadcastsModule,
    TemplatesModule,
    ConsumersModule,
    QueueModule,
    DevicesModule,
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
    { provide: APP_PIPE, useClass: AppValidationPipe },
  ],
  exports: [PrismaService, RedisService, RabbitMQService],
})
export class AppModule {}
