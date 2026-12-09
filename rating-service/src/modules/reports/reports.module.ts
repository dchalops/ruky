import { Module } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { BookingClient } from '../../clients/booking.client';
import { NotificationClient } from '../../clients/notification.client';
import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';

@Module({
  controllers: [ReportsController],
  providers: [
    PrismaService,
    RabbitMQService,
    BookingClient,
    NotificationClient,
    ReportsService,
  ],
  exports: [ReportsService],
})
export class ReportsModule {}
