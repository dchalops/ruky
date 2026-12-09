import { Module } from '@nestjs/common';
import { PricingRulesController } from './pricing-rules.controller';
import { PricingRulesService } from './pricing-rules.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';

@Module({
  controllers: [PricingRulesController],
  providers: [PricingRulesService, PrismaService, RabbitMQService],
  exports: [PricingRulesService],
})
export class PricingRulesModule {}
