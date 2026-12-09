import { Module } from '@nestjs/common';
import { SurgeZonesController } from './surge-zones.controller';
import { SurgeZonesService } from './surge-zones.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PostgisService } from '../../infrastructure/postgis/postgis.service';

@Module({
  controllers: [SurgeZonesController],
  providers: [SurgeZonesService, PrismaService, PostgisService],
})
export class SurgeZonesModule {}
