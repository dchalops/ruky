import { Module } from '@nestjs/common';
import { SubscriptionService } from './subscription.service';
import { ProfilesModule } from '../profiles/profiles.module';
import { EmergencyContactsModule } from '../emergency-contacts/emergency-contacts.module';
import { DriverMeController } from './driver-me.controller';
import {
  DocumentFilesController,
  DriversAdminController,
  DriversPublicController,
} from './drivers-admin.controller';
import { DriversService } from './drivers.service';
import { DriversRepository } from './drivers.repository';
import { DocumentsService } from './documents.service';
import { DocumentsRepository } from './documents.repository';
import { KycService } from './kyc.service';
import { AvailabilityService } from './availability.service';
import { DriversInternalController } from './drivers-internal.controller';

@Module({
  imports: [ProfilesModule, EmergencyContactsModule],
  controllers: [
    DriverMeController,
    DriversPublicController,
    DocumentFilesController,
    DriversAdminController,
    DriversInternalController,
  ],
  providers: [
    DriversService,
    DriversRepository,
    DocumentsService,
    DocumentsRepository,
    KycService,
    AvailabilityService,
    SubscriptionService,
  ],
  exports: [AvailabilityService, DriversRepository, SubscriptionService],
})
export class DriversModule {}
