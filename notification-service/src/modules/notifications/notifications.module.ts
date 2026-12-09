import { Module, forwardRef } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { PUSH_SERVICE } from '../../infrastructure/push/push.interface';
import { MockPushService } from '../../infrastructure/push/mock-push.service';
import { FcmPushService } from '../../infrastructure/push/fcm-push.service';
import { SMS_SERVICE } from '../../infrastructure/sms/sms.interface';
import { MockSmsService } from '../../infrastructure/sms/mock-sms.service';
import { TwilioSmsService } from '../../infrastructure/sms/twilio-sms.service';
import { EMAIL_SERVICE } from '../../infrastructure/email/email.interface';
import { MockEmailService } from '../../infrastructure/email/mock-email.service';
import { SendGridEmailService } from '../../infrastructure/email/sendgrid-email.service';
import { TemplatesModule } from '../templates/templates.module';
import { QueueModule } from '../queue/queue.module';
import { DevicesModule } from '../devices/devices.module';
import { NotificationsService } from './notifications.service';
import {
  InternalNotificationsController,
  NotificationsController,
} from './notifications.controller';

@Module({
  imports: [
    ConfigModule,
    TemplatesModule,
    DevicesModule,
    forwardRef(() => QueueModule),
  ],
  controllers: [NotificationsController, InternalNotificationsController],
  providers: [
    PrismaService,
    RedisService,
    NotificationsService,
    {
      provide: PUSH_SERVICE,
      useFactory: (config: ConfigService) => {
        // FCM needs a project id AND credentials; with only a project id the
        // firebase-admin app is never initialised and every push would fail.
        return config.get<string>('FIREBASE_PROJECT_ID') &&
          config.get<string>('FIREBASE_SERVICE_ACCOUNT_PATH')
          ? new FcmPushService(config)
          : new MockPushService();
      },
      inject: [ConfigService],
    },
    {
      provide: SMS_SERVICE,
      useFactory: (config: ConfigService) => {
        return config.get<string>('TWILIO_ACCOUNT_SID')
          ? new TwilioSmsService(config)
          : new MockSmsService();
      },
      inject: [ConfigService],
    },
    {
      provide: EMAIL_SERVICE,
      useFactory: (config: ConfigService) => {
        return config.get<string>('SENDGRID_API_KEY')
          ? new SendGridEmailService(config)
          : new MockEmailService();
      },
      inject: [ConfigService],
    },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
