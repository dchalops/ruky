import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { EarningsService } from './earnings.service';

@Module({
  imports: [ConfigModule],
  providers: [PrismaService, EarningsService],
  exports: [EarningsService],
})
export class EarningsModule {}
