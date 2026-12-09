import { Module } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { OutboxService } from './outbox.service';

@Module({
  providers: [PrismaService, RabbitMQService, OutboxService],
})
export class OutboxModule {}
