import { Module } from '@nestjs/common';
import { ServiceCategoriesPublicController, ServiceCategoriesAdminController } from './service-categories.controller';
import { ServiceCategoriesService } from './service-categories.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { CacheService } from '../../infrastructure/redis/cache.service';
import { RedisService } from '../../infrastructure/redis/redis.service';

@Module({
  controllers: [ServiceCategoriesPublicController, ServiceCategoriesAdminController],
  providers: [ServiceCategoriesService, PrismaService, CacheService, RedisService],
})
export class ServiceCategoriesModule {}
