import { Module } from '@nestjs/common';
import { VehiclesController, VehiclesReadController } from './vehicles.controller';
import { VehiclesService } from './vehicles.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@Module({
  controllers: [VehiclesReadController, VehiclesController],
  providers: [VehiclesService, PrismaService],
})
export class VehiclesModule {}
