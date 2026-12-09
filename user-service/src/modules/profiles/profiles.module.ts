import { Module } from '@nestjs/common';
import { ProfilesRepository } from './profiles.repository';
import { IdentityService } from './identity.service';
import { AvatarService } from './avatar.service';

@Module({
  providers: [ProfilesRepository, IdentityService, AvatarService],
  exports: [ProfilesRepository, IdentityService, AvatarService],
})
export class ProfilesModule {}
