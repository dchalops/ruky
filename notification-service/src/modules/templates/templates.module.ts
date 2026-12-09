import { Module } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TemplateService } from './template.service';

@Module({
  providers: [PrismaService, TemplateService],
  exports: [TemplateService],
})
export class TemplatesModule {}
