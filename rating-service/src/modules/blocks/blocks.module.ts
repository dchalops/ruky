import { Module } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { BlocksService } from './blocks.service';
import { BlocksController } from './blocks.controller';

@Module({
  controllers: [BlocksController],
  providers: [PrismaService, RabbitMQService, BlocksService],
  exports: [BlocksService],
})
export class BlocksModule {}
