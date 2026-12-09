import { Module } from '@nestjs/common';
import { SchedulesPublicController, SchedulesLookupController, SchedulesAdminController } from './schedules.controller';
import { SchedulesService } from './schedules.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';

@Module({
  controllers: [SchedulesPublicController, SchedulesLookupController, SchedulesAdminController],
  providers: [SchedulesService, PrismaService, RabbitMQService],
  exports: [SchedulesService],
})
export class SchedulesModule {}
