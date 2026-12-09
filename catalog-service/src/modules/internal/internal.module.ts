import { Module } from '@nestjs/common';
import { InternalController } from './internal.controller';
import { InternalService } from './internal.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PostgisService } from '../../infrastructure/postgis/postgis.service';

@Module({
  controllers: [InternalController],
  providers: [InternalService, PrismaService, PostgisService],
})
export class InternalModule {}
