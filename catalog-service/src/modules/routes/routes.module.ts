import { Module } from '@nestjs/common';
import { RoutesPublicController, RoutesAdminController } from './routes.controller';
import { RoutesService } from './routes.service';
import { RoutesRepository } from './routes.repository';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PostgisService } from '../../infrastructure/postgis/postgis.service';
import { CacheService } from '../../infrastructure/redis/cache.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';

@Module({
  controllers: [RoutesPublicController, RoutesAdminController],
  providers: [
    RoutesService,
    RoutesRepository,
    PrismaService,
    PostgisService,
    CacheService,
    RedisService,
    RabbitMQService,
  ],
  exports: [RoutesService],
})
export class RoutesModule {}
