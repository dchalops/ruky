import { Module } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { BookingClient } from '../../clients/booking.client';
import { RatingsService } from './ratings.service';
import { RatingsController } from './ratings.controller';

@Module({
  controllers: [RatingsController],
  providers: [
    PrismaService,
    RabbitMQService,
    BookingClient,
    RatingsService,
  ],
  exports: [RatingsService],
})
export class RatingsModule {}
