import { Module } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { NotificationClient } from '../../clients/notification.client';
import { ConsumersService } from './consumers.service';

@Module({
  providers: [PrismaService, RabbitMQService, NotificationClient, ConsumersService],
})
export class ConsumersModule {}
