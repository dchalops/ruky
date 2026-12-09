import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { paymentGatewayProvider } from '../../infrastructure/gateways/gateway.provider';
import { EarningsModule } from '../earnings/earnings.module';
import { PayoutsService } from './payouts.service';
import { PayoutsController } from './payouts.controller';
import { DriversMeController } from './drivers-me.controller';

@Module({
  imports: [ConfigModule, EarningsModule],
  controllers: [PayoutsController, DriversMeController],
  providers: [PrismaService, PayoutsService, paymentGatewayProvider],
  exports: [PayoutsService],
})
export class PayoutsModule {}
