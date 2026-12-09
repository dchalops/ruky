import { UserSyncService } from '../../src/modules/user-sync/user-sync.service';
import { UserEventsConsumer } from '../../src/modules/user-sync/user-events.consumer';
import {
  RabbitMQService,
  unwrapEnvelope,
} from '../../src/infrastructure/rabbitmq/rabbitmq.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { TokensService } from '../../src/modules/tokens/tokens.service';

describe('UserSyncService', () => {
  const userId = '11111111-1111-1111-1111-111111111111';
  let prisma: {
    user: { findUnique: jest.Mock; update: jest.Mock };
    otpCode: { deleteMany: jest.Mock };
    twoFactorSecret: { deleteMany: jest.Mock };
    faceTemplate: { deleteMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let redis: { set: jest.Mock };
  let tokens: { revokeAllForUser: jest.Mock };
  let service: UserSyncService;

  const baseUser = {
    id: userId,
    phone: '+593991234567',
    email: 'old@ruky.ec',
    firstName: 'Old',
    lastName: 'Name',
    role: 'CLIENT',
    status: 'ACTIVE',
    deletionRequestedAt: null as Date | null,
    anonymizedAt: null as Date | null,
  };

  beforeEach(() => {
    prisma = {
      user: { findUnique: jest.fn(), update: jest.fn((args) => args) },
      otpCode: { deleteMany: jest.fn((args) => args) },
      twoFactorSecret: { deleteMany: jest.fn((args) => args) },
      faceTemplate: { deleteMany: jest.fn((args) => args) },
      $transaction: jest.fn(),
    };
    redis = { set: jest.fn() };
    tokens = { revokeAllForUser: jest.fn() };
    service = new UserSyncService(
      prisma as unknown as PrismaService,
      redis as unknown as RedisService,
      tokens as unknown as TokensService,
    );
  });

  describe('user.profile_updated', () => {
    it('syncs first/last name and email', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser });

      await service.onProfileUpdated({
        userId,
        role: 'CLIENT',
        firstName: ' Ana ',
        lastName: 'Pérez',
        email: 'Ana@Ruky.EC',
        avatarUrl: '/avatars/x.jpg',
        occurredAt: '2026-11-18T00:00:00Z',
      });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: userId },
        data: { firstName: 'Ana', lastName: 'Pérez', email: 'ana@ruky.ec' },
      });
    });

    it('accepts snake_case keys and never clears the email', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser });

      await service.onProfileUpdated({ user_id: userId, first_name: 'Luis', email: null });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: userId },
        data: { firstName: 'Luis' },
      });
    });

    it('ignores avatar-only updates', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser });
      await service.onProfileUpdated({ userId, role: 'DRIVER', avatarUrl: '/a.jpg' });
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('falls back to names only when the email belongs to another account', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser });
      prisma.user.update
        .mockRejectedValueOnce(Object.assign(new Error('unique'), { code: 'P2002' }))
        .mockResolvedValueOnce({});

      await service.onProfileUpdated({ userId, firstName: 'Ana', email: 'taken@ruky.ec' });

      expect(prisma.user.update).toHaveBeenLastCalledWith({
        where: { id: userId },
        data: { firstName: 'Ana' },
      });
    });

    it('skips unknown users, staff accounts and invalid ids', async () => {
      prisma.user.findUnique.mockResolvedValueOnce(null);
      await service.onProfileUpdated({ userId, firstName: 'X' });

      prisma.user.findUnique.mockResolvedValueOnce({ ...baseUser, role: 'SUPER_ADMIN' });
      await service.onProfileUpdated({ userId, firstName: 'X' });

      await service.onProfileUpdated({ userId: 'nope', firstName: 'X' });

      expect(prisma.user.update).not.toHaveBeenCalled();
      expect(prisma.user.findUnique).toHaveBeenCalledTimes(2);
    });

    it('does not resurrect an anonymized identity', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser, anonymizedAt: new Date() });
      await service.onProfileUpdated({ userId, firstName: 'X' });
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('user.deletion_requested / user.deletion_cancelled', () => {
    it('marks the account with the requested date', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser });

      await service.onDeletionRequested({
        userId,
        role: 'CLIENT',
        requestedAt: '2026-11-18T10:00:00.000Z',
        scheduledFor: '2026-11-25T10:00:00.000Z',
      });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: userId },
        data: { deletionRequestedAt: new Date('2026-11-18T10:00:00.000Z') },
      });
    });

    it('clears the mark on cancellation', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser, deletionRequestedAt: new Date() });

      await service.onDeletionCancelled({ userId, role: 'CLIENT' });

      expect(prisma.user.update).toHaveBeenCalledWith({
        where: { id: userId },
        data: { deletionRequestedAt: null },
      });
    });

    it('cancellation without a pending request is a no-op', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser });
      await service.onDeletionCancelled({ userId });
      expect(prisma.user.update).not.toHaveBeenCalled();
    });
  });

  describe('user.anonymized', () => {
    it('wipes the identity and revokes every session', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser, role: 'DRIVER' });

      await service.onAnonymized({ userId, role: 'DRIVER' });

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      const update = prisma.user.update.mock.calls[0][0];
      expect(update.where).toEqual({ id: userId });
      expect(update.data).toMatchObject({
        firstName: 'Usuario',
        lastName: UserSyncService.anonymousLastName(userId),
        phone: UserSyncService.anonymousPhone(userId),
        email: null,
        avatarUrl: null,
        passwordHash: null,
        status: 'DELETED',
      });
      expect(update.data.anonymizedAt).toBeInstanceOf(Date);
      expect(UserSyncService.anonymousPhone(userId).length).toBeLessThanOrEqual(20);
      expect(prisma.otpCode.deleteMany).toHaveBeenCalledWith({ where: { userId } });
      expect(prisma.twoFactorSecret.deleteMany).toHaveBeenCalledWith({ where: { userId } });
      // Biometric data is erased with the identity.
      expect(prisma.faceTemplate.deleteMany).toHaveBeenCalledWith({ where: { userId } });
      expect(tokens.revokeAllForUser).toHaveBeenCalledWith(userId);
      expect(redis.set).toHaveBeenCalledWith(`suspended:${userId}`, '1', 86400);
    });

    it('is idempotent: already anonymized users only get sessions revoked', async () => {
      prisma.user.findUnique.mockResolvedValue({ ...baseUser, anonymizedAt: new Date() });

      await service.onAnonymized({ userId });

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(tokens.revokeAllForUser).toHaveBeenCalledWith(userId);
    });

    it('matches the user-service anonymised name', () => {
      // user-service AccountDeletionWorker.anonymousName: sha256(userId).slice(0, 8)
      expect(UserSyncService.anonymousLastName(userId)).toMatch(/^eliminado #[0-9a-f]{8}$/);
    });
  });
});

describe('UserEventsConsumer', () => {
  it('subscribes to the four user-service routing keys on user.events', async () => {
    const rabbitmq = { subscribe: jest.fn().mockResolvedValue(undefined) };
    const sync = {
      onProfileUpdated: jest.fn(),
      onDeletionRequested: jest.fn(),
      onDeletionCancelled: jest.fn(),
      onAnonymized: jest.fn(),
    };
    const consumer = new UserEventsConsumer(
      rabbitmq as unknown as RabbitMQService,
      sync as unknown as UserSyncService,
    );

    await consumer.onApplicationBootstrap();

    const calls = rabbitmq.subscribe.mock.calls.map((c) => [c[0], c[1], c[2]]);
    expect(calls).toEqual([
      ['user.events', 'user.profile_updated', 'auth-service.user.profile_updated'],
      ['user.events', 'user.deletion_requested', 'auth-service.user.deletion_requested'],
      ['user.events', 'user.deletion_cancelled', 'auth-service.user.deletion_cancelled'],
      ['user.events', 'user.anonymized', 'auth-service.user.anonymized'],
    ]);

    const handler = rabbitmq.subscribe.mock.calls[3][3];
    await handler({ userId: 'x' });
    expect(sync.onAnonymized).toHaveBeenCalledWith({ userId: 'x' });
  });

  it('keeps subscribing when one binding fails', async () => {
    const rabbitmq = {
      subscribe: jest.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined),
    };
    const consumer = new UserEventsConsumer(
      rabbitmq as unknown as RabbitMQService,
      {} as UserSyncService,
    );
    await consumer.onApplicationBootstrap();
    expect(rabbitmq.subscribe).toHaveBeenCalledTimes(4);
  });
});

describe('unwrapEnvelope', () => {
  it('returns plain NestJS payloads as-is', () => {
    expect(unwrapEnvelope({ userId: 'a', occurredAt: 'x' })).toEqual({ userId: 'a', occurredAt: 'x' });
  });

  it('unwraps Go outbox envelopes', () => {
    expect(
      unwrapEnvelope({ event_id: 1, event_type: 'x', payload: { userId: 'a' } }),
    ).toEqual({ userId: 'a' });
  });

  it('tolerates non-objects', () => {
    expect(unwrapEnvelope(null)).toEqual({});
  });
});
