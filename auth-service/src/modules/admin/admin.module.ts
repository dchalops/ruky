import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { TokensModule } from '../tokens/tokens.module';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';

@Module({
  imports: [TokensModule],
  controllers: [AdminController],
  providers: [AdminService, PrismaService, RedisService, RabbitMQService],
})
export class AdminModule {}
