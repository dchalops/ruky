import { Module } from '@nestjs/common';
import { StopsPublicController, StopsAdminController } from './stops.controller';
import { StopsService } from './stops.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PostgisService } from '../../infrastructure/postgis/postgis.service';
import { CacheService } from '../../infrastructure/redis/cache.service';
import { RedisService } from '../../infrastructure/redis/redis.service';

@Module({
  controllers: [StopsPublicController, StopsAdminController],
  providers: [StopsService, PrismaService, PostgisService, CacheService, RedisService],
  exports: [StopsService],
})
export class StopsModule {}
