import { Module } from '@nestjs/common';
import { EmergencyContactsController } from './emergency-contacts.controller';
import { EmergencyContactsService } from './emergency-contacts.service';
import { EmergencyContactsRepository } from './emergency-contacts.repository';

@Module({
  controllers: [EmergencyContactsController],
  providers: [EmergencyContactsService, EmergencyContactsRepository],
  // Staff detail of clients / drivers shows them (panel, emergencies).
  exports: [EmergencyContactsService],
})
export class EmergencyContactsModule {}
