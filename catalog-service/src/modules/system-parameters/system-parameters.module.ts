import { Module } from '@nestjs/common';
import { SystemParametersController } from './system-parameters.controller';
import { SystemParametersService } from './system-parameters.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@Module({
  controllers: [SystemParametersController],
  providers: [SystemParametersService, PrismaService],
})
export class SystemParametersModule {}
