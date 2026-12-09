import { Module } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { UserClient } from '../../clients/user.client';
import { SupportAdminController, SupportUserController } from './support.controller';
import { SupportRepository } from './support.repository';
import { SupportService } from './support.service';

@Module({
  controllers: [SupportUserController, SupportAdminController],
  providers: [
    PrismaService,
    RabbitMQService,
    UserClient,
    SupportRepository,
    SupportService,
  ],
  exports: [SupportService],
})
export class SupportModule {}
