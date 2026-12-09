import { Module } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { DeviceTokensService } from './device-tokens.service';
import { DevicesController, InternalDevicesController } from './devices.controller';

@Module({
  controllers: [DevicesController, InternalDevicesController],
  providers: [PrismaService, DeviceTokensService],
  exports: [DeviceTokensService],
})
export class DevicesModule {}
