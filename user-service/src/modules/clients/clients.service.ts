import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { notFound } from '../../common/errors';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { PublicUrlService } from '../../infrastructure/storage/public-url.service';
import { NotificationClient } from '../../clients/notification.client';
import { IdentityService } from '../profiles/identity.service';
import { ProfilesRepository } from '../profiles/profiles.repository';
import { AvatarService } from '../profiles/avatar.service';
import { toClientDto, scheduledDeletionAt } from '../profiles/profile.mapper';
import {
  FcmTokenDto,
  UpdateClientProfileDto,
  UpdateRatingDto,
} from '../profiles/dto/profile.dto';

@Injectable()
export class ClientsService {
  private readonly graceDays: number;

  constructor(
    private readonly identity: IdentityService,
    private readonly repo: ProfilesRepository,
    private readonly avatars: AvatarService,
    private readonly rabbitmq: RabbitMQService,
    private readonly urls: PublicUrlService,
    private readonly notifications: NotificationClient,
    config: ConfigService,
  ) {
    this.graceDays = Number(config.get('ACCOUNT_DELETION_GRACE_DAYS') ?? 7);
  }

  private dto(profile: Parameters<typeof toClientDto>[0]) {
    return toClientDto(profile, (u) => this.urls.toPublic(u), this.graceDays);
  }

  async getMe(user: AuthUser) {
    return this.dto(await this.identity.ensureClient(user));
  }

  async updateMe(user: AuthUser, input: UpdateClientProfileDto) {
    await this.identity.ensureClient(user);
    const data: Prisma.ClientProfileUpdateInput = {};
    if (input.firstName !== undefined) data.firstName = input.firstName.trim();
    if (input.lastName !== undefined) data.lastName = input.lastName.trim();
    if (input.email !== undefined) data.email = input.email.trim().toLowerCase();
    if (input.bio !== undefined) data.bio = input.bio;
    if (input.bloodType !== undefined) data.bloodType = input.bloodType || null;
    if (input.birthday !== undefined) data.birthday = input.birthday || null;

    const updated = await this.repo.updateClient(user.userId, data);
    await this.rabbitmq.publish('user.profile_updated', {
      userId: updated.id,
      role: 'CLIENT',
      firstName: updated.firstName,
      lastName: updated.lastName,
      email: updated.email,
      avatarUrl: updated.avatarUrl,
    });
    return this.dto(updated);
  }

  async uploadAvatar(user: AuthUser, buffer: Buffer): Promise<{ avatarUrl: string }> {
    const profile = await this.identity.ensureClient(user);
    const url = await this.avatars.replaceAvatar('client', user.userId, profile.avatarUrl, buffer);
    await this.rabbitmq.publish('user.profile_updated', {
      userId: user.userId,
      role: 'CLIENT',
      avatarUrl: url,
    });
    return { avatarUrl: this.urls.toPublic(url)! };
  }

  async registerFcmToken(user: AuthUser, input: FcmTokenDto): Promise<void> {
    await this.identity.ensureClient(user);
    await this.repo.updateClient(user.userId, {
      notificationPushToken: input.token,
      pushPlatform: input.platform ?? null,
    });
    await this.notifications.registerDeviceToken({
      userId: user.userId,
      token: input.token,
      platform: input.platform,
      app: 'PASSENGER',
    });
  }

  /**
   * Right to be forgotten (docs/05-seguridad): mark deletion_requested_at,
   * keep the account during the grace period, anonymise afterwards
   * (AccountDeletionWorker). Idempotent.
   */
  async requestDeletion(user: AuthUser) {
    const profile = await this.identity.ensureClient(user);
    let requestedAt = profile.deletionRequestedAt;
    if (!requestedAt) {
      requestedAt = new Date();
      await this.repo.updateClient(user.userId, { deletionRequestedAt: requestedAt });
      await this.rabbitmq.publish('user.deletion_requested', {
        userId: user.userId,
        role: 'CLIENT',
        requestedAt: requestedAt.toISOString(),
        scheduledFor: scheduledDeletionAt(requestedAt, this.graceDays),
      });
    }
    return {
      status: 'DELETION_REQUESTED',
      deletionRequestedAt: requestedAt.toISOString(),
      scheduledDeletionAt: scheduledDeletionAt(requestedAt, this.graceDays),
    };
  }

  async cancelDeletion(user: AuthUser) {
    const profile = await this.identity.ensureClient(user);
    if (profile.anonymizedAt) {
      throw notFound('PROFILE_NOT_FOUND', 'La cuenta ya fue eliminada');
    }
    if (!profile.deletionRequestedAt) return this.dto(profile);
    const updated = await this.repo.updateClient(user.userId, { deletionRequestedAt: null });
    await this.rabbitmq.publish('user.deletion_cancelled', {
      userId: user.userId,
      role: 'CLIENT',
    });
    return this.dto(updated);
  }

  // ── staff / internal ──

  async getById(id: string) {
    const profile = await this.repo.findClient(id);
    if (!profile) {
      throw notFound('PROFILE_NOT_FOUND', `No se encontró un perfil de cliente con ID ${id}`);
    }
    return this.dto(profile);
  }

  async setRating(id: string, input: UpdateRatingDto) {
    const profile = await this.repo.findClient(id);
    if (!profile) {
      throw notFound('PROFILE_NOT_FOUND', `No se encontró un perfil de cliente con ID ${id}`);
    }
    const updated = await this.repo.updateClient(id, {
      ratingAsClient: new Prisma.Decimal(input.rating.toFixed(2)),
      ...(input.totalTrips !== undefined ? { totalTrips: input.totalTrips } : {}),
    });
    return this.dto(updated);
  }
}
