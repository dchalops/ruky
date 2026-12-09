import { Module } from '@nestjs/common';
import { HolidaysController } from './holidays.controller';
import { HolidaysService } from './holidays.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@Module({
  controllers: [HolidaysController],
  providers: [HolidaysService, PrismaService],
})
export class HolidaysModule {}
