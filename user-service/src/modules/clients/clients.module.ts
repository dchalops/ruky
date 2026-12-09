import { Module } from '@nestjs/common';
import { ProfilesModule } from '../profiles/profiles.module';
import { EmergencyContactsModule } from '../emergency-contacts/emergency-contacts.module';
import { ClientsAdminController, ClientsController } from './clients.controller';
import { ClientsService } from './clients.service';
import { AccountDeletionWorker } from './account-deletion.worker';

@Module({
  imports: [ProfilesModule, EmergencyContactsModule],
  controllers: [ClientsController, ClientsAdminController],
  providers: [ClientsService, AccountDeletionWorker],
  exports: [ClientsService],
})
export class ClientsModule {}
