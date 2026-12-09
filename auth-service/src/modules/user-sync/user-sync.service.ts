import { Injectable, Logger } from '@nestjs/common';
import { Prisma, UserRole, UserStatus } from '@prisma/client';
import { createHash } from 'crypto';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { TokensService } from '../tokens/tokens.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Roles whose identity is owned by user-service profiles. Staff accounts are never touched. */
const SYNCED_ROLES: UserRole[] = [UserRole.CLIENT, UserRole.DRIVER];

/** Same TTL as the admin suspension flag checked by JwtAuthGuard. */
const REVOKED_FLAG_TTL_SECONDS = 86_400;

type Payload = Record<string, unknown>;

/**
 * Applies user-service events (exchange `user.events`) to auth_db.
 * Payloads are camelCase (snake_case tolerated):
 *  user.profile_updated    { userId, role, firstName?, lastName?, email?, avatarUrl? }
 *  user.deletion_requested { userId, role, requestedAt, scheduledFor }
 *  user.deletion_cancelled { userId, role }
 *  user.anonymized         { userId, role }
 * Unknown users and malformed payloads are ignored (acked).
 */
@Injectable()
export class UserSyncService {
  private readonly logger = new Logger(UserSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly tokens: TokensService,
  ) {}

  /** Mirrors the user-service anonymised name ("Usuario eliminado #hash"). */
  static anonymousLastName(userId: string): string {
    return `eliminado #${sha256(userId).slice(0, 8)}`;
  }

  /** Unique, non-dialable placeholder for the NOT NULL UNIQUE phone column (≤ 20 chars). */
  static anonymousPhone(userId: string): string {
    return `del-${sha256(userId).slice(0, 16)}`;
  }

  async onProfileUpdated(p: Payload): Promise<void> {
    const user = await this.findSyncable(p, 'user.profile_updated');
    if (!user || user.anonymizedAt) return;

    const data: Prisma.UserUpdateInput = {};
    const firstName = name(pick(p, 'firstName', 'first_name'));
    const lastName = name(pick(p, 'lastName', 'last_name'));
    if (firstName) data.firstName = firstName;
    if (lastName) data.lastName = lastName;

    // Never clear an email from an event (a null may just mean "unknown").
    const rawEmail = pick(p, 'email');
    const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
    if (email && email.length <= 255 && email !== user.email) data.email = email;

    if (Object.keys(data).length === 0) return;

    try {
      await this.prisma.user.update({ where: { id: user.id }, data });
    } catch (error) {
      if (!isUniqueViolation(error) || !data.email) throw error;
      this.logger.warn(`Email of ${user.id} is already used by another account; syncing names only`);
      delete data.email;
      if (Object.keys(data).length) {
        await this.prisma.user.update({ where: { id: user.id }, data });
      }
    }
    this.logger.log(`Profile of ${user.id} synced from user-service`);
  }

  async onDeletionRequested(p: Payload): Promise<void> {
    const user = await this.findSyncable(p, 'user.deletion_requested');
    if (!user || user.anonymizedAt) return;
    const at = parseDate(pick(p, 'requestedAt', 'requested_at')) ?? new Date();
    await this.prisma.user.update({ where: { id: user.id }, data: { deletionRequestedAt: at } });
    this.logger.log(`User ${user.id} marked for deletion (${at.toISOString()})`);
  }

  async onDeletionCancelled(p: Payload): Promise<void> {
    const user = await this.findSyncable(p, 'user.deletion_cancelled');
    if (!user || user.anonymizedAt || !user.deletionRequestedAt) return;
    await this.prisma.user.update({ where: { id: user.id }, data: { deletionRequestedAt: null } });
    this.logger.log(`Deletion request of ${user.id} cancelled`);
  }

  /** Wipes the identity, disables every credential and revokes all sessions. Idempotent. */
  async onAnonymized(p: Payload): Promise<void> {
    const user = await this.findSyncable(p, 'user.anonymized');
    if (!user) return;
    const id = user.id;

    if (!user.anonymizedAt) {
      await this.prisma.$transaction([
        this.prisma.user.update({
          where: { id },
          data: {
            firstName: 'Usuario',
            lastName: UserSyncService.anonymousLastName(id),
            phone: UserSyncService.anonymousPhone(id),
            email: null,
            avatarUrl: null,
            passwordHash: null,
            status: UserStatus.DELETED,
            deletionRequestedAt: user.deletionRequestedAt ?? new Date(),
            anonymizedAt: new Date(),
          },
        }),
        this.prisma.otpCode.deleteMany({ where: { userId: id } }),
        this.prisma.twoFactorSecret.deleteMany({ where: { userId: id } }),
        this.prisma.faceTemplate.deleteMany({ where: { userId: id } }),
      ]);
    }

    // Refresh tokens can no longer rotate; live access tokens are rejected by
    // JwtAuthGuard through the same flag used for suspensions.
    await this.tokens.revokeAllForUser(id);
    await this.redis.set(`suspended:${id}`, '1', REVOKED_FLAG_TTL_SECONDS);
    this.logger.warn(`User ${id} anonymized and sessions revoked`);
  }

  private async findSyncable(p: Payload, event: string) {
    const userId = pick(p, 'userId', 'user_id');
    if (typeof userId !== 'string' || !UUID_RE.test(userId)) {
      this.logger.warn(`${event} without a valid userId — skipped`);
      return null;
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      this.logger.warn(`${event} for unknown user ${userId} — skipped`);
      return null;
    }
    if (!SYNCED_ROLES.includes(user.role)) {
      this.logger.warn(`${event} for staff account ${userId} (${user.role}) — skipped`);
      return null;
    }
    return user;
  }
}

function pick(p: Payload, ...keys: string[]): unknown {
  for (const k of keys) {
    if (p[k] !== undefined && p[k] !== null) return p[k];
  }
  return undefined;
}

function name(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t ? t.slice(0, 100) : undefined;
}

function parseDate(v: unknown): Date | undefined {
  if (typeof v !== 'string') return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
}

function sha256(v: string): string {
  return createHash('sha256').update(v).digest('hex');
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: string }).code === 'P2002'
  );
}
