import { Module } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RefundsModule } from '../refunds/refunds.module';
import { PaymentsModule } from '../payments/payments.module';
import { AdminPaymentsService } from './admin-payments.service';
import {
  AdminPaymentsController,
  AdminReportsController,
  PaymentsRevenueController,
} from './admin.controller';

@Module({
  imports: [RefundsModule, PaymentsModule],
  controllers: [AdminPaymentsController, AdminReportsController, PaymentsRevenueController],
  providers: [PrismaService, AdminPaymentsService],
})
export class AdminModule {}
