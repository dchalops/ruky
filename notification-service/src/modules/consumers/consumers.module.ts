import { Module } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { ConsumersService } from './consumers.service';
import { RecipientDirectoryService } from './recipient-directory.service';

@Module({
  imports: [NotificationsModule],
  providers: [
    PrismaService,
    RabbitMQService,
    RecipientDirectoryService,
    ConsumersService,
  ],
})
export class ConsumersModule {}
