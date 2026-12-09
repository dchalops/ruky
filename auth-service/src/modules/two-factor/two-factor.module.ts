import { Module } from '@nestjs/common';
import { TwoFactorService } from './two-factor.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@Module({
  providers: [TwoFactorService, PrismaService],
  exports: [TwoFactorService],
})
export class TwoFactorModule {}
