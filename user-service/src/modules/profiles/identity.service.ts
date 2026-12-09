import { Injectable, Logger } from '@nestjs/common';
import { ClientProfile, DriverProfile } from '@prisma/client';
import { AuthClient, AuthIdentity } from '../../clients/auth.client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ProfilesRepository } from './profiles.repository';

/**
 * Lazily materialises profiles from the JWT. Identity fields (name, phone,
 * email, account status) are owned by auth-service: they are copied into the
 * profile on first access via GET /api/v1/auth/me (forwarding the caller's
 * token) and re-fetched until one sync succeeds. Later edits made through
 * PATCH /users/me or /drivers/me are kept locally and announced with
 * `user.profile_updated`.
 */
@Injectable()
export class IdentityService {
  private readonly logger = new Logger(IdentityService.name);
  /** Last failed sync attempt per user: avoids calling auth-service on every request. */
  private readonly failedSyncAt = new Map<string, number>();
  static readonly SYNC_RETRY_MS = 60_000;

  constructor(
    private readonly repo: ProfilesRepository,
    private readonly authClient: AuthClient,
  ) {}

  async ensureClient(user: AuthUser): Promise<ClientProfile> {
    const existing = await this.repo.findClient(user.userId);
    if (existing && (existing.identitySyncedAt || this.recentlyFailed(user.userId))) return existing;

    const identity = await this.fetchIdentity(user);
    if (!existing) {
      return this.repo.createClientIfAbsent(user.userId, this.toSeed(identity));
    }
    if (!identity) return existing;
    return this.repo.updateClient(user.userId, this.mergeMissing(existing, identity));
  }

  async ensureDriver(user: AuthUser): Promise<DriverProfile> {
    const existing = await this.repo.findDriver(user.userId);
    if (existing && (existing.identitySyncedAt || this.recentlyFailed(user.userId))) return existing;

    const identity = await this.fetchIdentity(user);
    if (!existing) {
      return this.repo.createDriverIfAbsent(user.userId, this.toSeed(identity));
    }
    if (!identity) return existing;
    return this.repo.updateDriver(user.userId, this.mergeMissing(existing, identity));
  }

  private recentlyFailed(userId: string): boolean {
    const at = this.failedSyncAt.get(userId);
    return at !== undefined && Date.now() - at < IdentityService.SYNC_RETRY_MS;
  }

  private async fetchIdentity(user: AuthUser): Promise<AuthIdentity | null> {
    let identity = await this.authClient.getMe(user.token);
    if (identity && identity.id !== user.userId) {
      this.logger.warn(`auth /me returned ${identity.id} for token of ${user.userId}; ignoring`);
      identity = null;
    }
    if (identity) {
      this.failedSyncAt.delete(user.userId);
    } else {
      if (this.failedSyncAt.size > 10_000) this.failedSyncAt.clear();
      this.failedSyncAt.set(user.userId, Date.now());
    }
    return identity;
  }

  private toSeed(identity: AuthIdentity | null) {
    if (!identity) return {};
    return {
      firstName: identity.firstName,
      lastName: identity.lastName,
      phone: identity.phone,
      email: identity.email,
      avatarUrl: identity.avatarUrl,
      accountStatus: identity.status || 'ACTIVE',
      identitySyncedAt: new Date(),
    };
  }

  /** Fill only fields that are still empty locally (local edits win). */
  private mergeMissing(
    profile: Pick<ClientProfile, 'firstName' | 'lastName' | 'phone' | 'email' | 'avatarUrl'>,
    identity: AuthIdentity,
  ) {
    return {
      firstName: profile.firstName || identity.firstName,
      lastName: profile.lastName || identity.lastName,
      phone: profile.phone || identity.phone,
      email: profile.email ?? identity.email,
      avatarUrl: profile.avatarUrl ?? identity.avatarUrl,
      accountStatus: identity.status || undefined,
      identitySyncedAt: new Date(),
    };
  }
}
