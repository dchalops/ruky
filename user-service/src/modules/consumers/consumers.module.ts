import { Module } from '@nestjs/common';
import { ProfilesModule } from '../profiles/profiles.module';
import { DriversModule } from '../drivers/drivers.module';
import { ConsumersService } from './consumers.service';
import { ConsumersRepository } from './consumers.repository';

@Module({
  imports: [ProfilesModule, DriversModule],
  providers: [ConsumersService, ConsumersRepository],
})
export class ConsumersModule {}
