import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { paymentGatewayProvider } from '../../infrastructure/gateways/gateway.provider';
import { EarningsModule } from '../earnings/earnings.module';
import { RefundsService } from './refunds.service';
import { RefundsController } from './refunds.controller';

@Module({
  imports: [ConfigModule, EarningsModule],
  controllers: [RefundsController],
  providers: [PrismaService, RefundsService, paymentGatewayProvider],
  exports: [RefundsService],
})
export class RefundsModule {}
