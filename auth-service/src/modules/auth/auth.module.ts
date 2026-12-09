import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';
import { OtpModule } from '../otp/otp.module';
import { TokensModule } from '../tokens/tokens.module';
import { TwoFactorModule } from '../two-factor/two-factor.module';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { TwilioSmsService } from '../../infrastructure/sms/twilio-sms.service';
import { MockSmsService } from '../../infrastructure/sms/mock-sms.service';
import { SMS_SERVICE } from '../../infrastructure/sms/sms.interface';
import { FaceController } from '../face/face.controller';
import { FaceAuthService } from '../face/face-auth.service';
import { FaceEngineService } from '../face/face-engine.service';

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    OtpModule,
    TokensModule, // exports JwtModule
    TwoFactorModule,
  ],
  controllers: [AuthController, FaceController],
  providers: [
    AuthService,
    FaceAuthService,
    FaceEngineService,
    JwtStrategy,
    PrismaService,
    RedisService,
    RabbitMQService,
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
  exports: [AuthService],
})
export class AuthModule {}
