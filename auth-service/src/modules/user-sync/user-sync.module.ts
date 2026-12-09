import { Module } from '@nestjs/common';
import { TokensModule } from '../tokens/tokens.module';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { UserSyncService } from './user-sync.service';
import { UserEventsConsumer } from './user-events.consumer';

/** Consumes user-service events (exchange `user.events`). */
@Module({
  imports: [TokensModule],
  providers: [UserSyncService, UserEventsConsumer, PrismaService, RedisService, RabbitMQService],
})
export class UserSyncModule {}
