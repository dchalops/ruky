import { Module, forwardRef } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { QueueService } from './queue.service';
import { NotificationProcessor } from './notification.processor';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'notifications' }),
    forwardRef(() => NotificationsModule),
  ],
  providers: [PrismaService, RedisService, QueueService, NotificationProcessor],
  exports: [QueueService],
})
export class QueueModule {}
