import { Module } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { EarningsModule } from '../earnings/earnings.module';
import { PaymentsModule } from '../payments/payments.module';
import { RefundsModule } from '../refunds/refunds.module';
import { PromotionsModule } from '../promotions/promotions.module';
import { BookingSagaService } from './booking-saga.service';
import { ConsumersService } from './consumers.service';
import { TipsModule } from '../earnings/tips.module';

@Module({
  imports: [PaymentsModule, RefundsModule, EarningsModule, PromotionsModule, TipsModule],
  providers: [PrismaService, RabbitMQService, BookingSagaService, ConsumersService],
})
export class ConsumersModule {}
