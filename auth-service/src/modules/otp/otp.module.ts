import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OtpService } from './otp.service';
import { OtpRepository } from './otp.repository';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { SMS_SERVICE } from '../../infrastructure/sms/sms.interface';
import { TwilioSmsService } from '../../infrastructure/sms/twilio-sms.service';
import { MockSmsService } from '../../infrastructure/sms/mock-sms.service';

@Module({
  providers: [
    OtpService,
    OtpRepository,
    PrismaService,
    RedisService,
    {
      provide: SMS_SERVICE,
      useFactory: (config: ConfigService) => {
        const env = config.get<string>('NODE_ENV', 'development');
        if (env === 'production') {
          return new TwilioSmsService(config);
        }
        return new MockSmsService();
      },
      inject: [ConfigService],
    },
  ],
  exports: [OtpService],
})
export class OtpModule {}
