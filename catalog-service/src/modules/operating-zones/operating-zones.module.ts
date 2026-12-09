import { Module } from '@nestjs/common';
import { OperatingZonesPublicController, OperatingZonesAdminController } from './operating-zones.controller';
import { OperatingZonesService } from './operating-zones.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PostgisService } from '../../infrastructure/postgis/postgis.service';

@Module({
  controllers: [OperatingZonesPublicController, OperatingZonesAdminController],
  providers: [OperatingZonesService, PrismaService, PostgisService],
})
export class OperatingZonesModule {}
