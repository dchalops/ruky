import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PaymentsModule } from '../payments/payments.module';
import {
  AdminPromotionsController,
  AdminReferralsController,
  PromotionsController,
  ReferralsController,
} from './promotions.controller';
import { PromotionsService } from './promotions.service';
import { ReferralsService } from './referrals.service';

@Module({
  imports: [ConfigModule, PaymentsModule],
  controllers: [PromotionsController, AdminPromotionsController, ReferralsController, AdminReferralsController],
  providers: [PrismaService, PromotionsService, ReferralsService],
  exports: [PromotionsService, ReferralsService],
})
export class PromotionsModule {}
