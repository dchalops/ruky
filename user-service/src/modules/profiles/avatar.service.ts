import { Injectable } from '@nestjs/common';
import {
  FileStorageService,
  IMAGE_MIMES,
} from '../../infrastructure/storage/file-storage.service';
import { AVATAR_PUBLIC_PREFIX } from '../../infrastructure/storage/public-url.service';
import { ProfilesRepository } from './profiles.repository';

/** Avatars are public images served by @fastify/static under AVATAR_PUBLIC_PREFIX. */
@Injectable()
export class AvatarService {
  constructor(
    private readonly storage: FileStorageService,
    private readonly repo: ProfilesRepository,
  ) {}

  /** Stores the image, points the profile at it and deletes the previous file. */
  async replaceAvatar(
    kind: 'client' | 'driver',
    userId: string,
    previousUrl: string | null,
    buffer: Buffer,
  ): Promise<string> {
    const stored = await this.storage.save('avatars', buffer, IMAGE_MIMES);
    const url = `${AVATAR_PUBLIC_PREFIX}${stored.key.slice('avatars/'.length)}`;
    if (kind === 'client') {
      await this.repo.updateClient(userId, { avatarUrl: url });
    } else {
      await this.repo.updateDriver(userId, { avatarUrl: url });
    }
    await this.removeLocalAvatar(previousUrl);
    return url;
  }

  /** Deletes the file behind an avatar URL if it is one of ours. */
  async removeLocalAvatar(url: string | null | undefined): Promise<void> {
    if (!url || !url.startsWith(AVATAR_PUBLIC_PREFIX)) return;
    await this.storage.remove(`avatars/${url.slice(AVATAR_PUBLIC_PREFIX.length)}`);
  }
}
