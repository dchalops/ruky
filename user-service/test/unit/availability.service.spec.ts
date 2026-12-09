import { HttpException } from '@nestjs/common';
import { DriverProfile } from '@prisma/client';
import {
  AvailabilityService,
  availabilityKey,
  GEO_ONLINE_KEY,
  locationStatusKey,
} from '../../src/modules/drivers/availability.service';
import { computeAccess } from '../../src/modules/drivers/subscription.policy';
import { AuthUser } from '../../src/common/decorators/current-user.decorator';

const DRIVER_ID = '11111111-1111-4111-8111-111111111111';
const user: AuthUser = { userId: DRIVER_ID, role: 'DRIVER', token: 't' };

function profile(overrides: Partial<DriverProfile> = {}): DriverProfile {
  return {
    id: DRIVER_ID,
    firstName: 'Juan',
    lastName: 'Pérez',
    phone: '+593990000001',
    email: null,
    avatarUrl: null,
    bio: null,
    bloodType: null,
    birthday: null,
    billingMode: null,
    licenseNumber: null,
    licenseExpiry: null,
    vehicleId: null,
    rating: 5 as never,
    ratingCount: 0,
    totalTrips: 0,
    balance: 0 as never,
    status: 'OFFLINE',
    onlineSince: null,
    lastLatitude: null,
    lastLongitude: null,
    lastSeenAt: null,
    notificationPushToken: null,
    pushPlatform: null,
    accountStatus: 'ACTIVE',
    identitySyncedAt: new Date(),
    deletionRequestedAt: null,
    anonymizedAt: null,
    // Subscription paid far ahead and no block: access enabled by default.
    subscriptionPaidThrough: '2099-12',
    subscriptionBonusUntil: null,
    blockReason: null,
    blockMessage: null,
    blockedAt: null,
    blockedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function setup(
  p: DriverProfile,
  kycStatus = 'APPROVED',
  expired: string[] = [],
  picoPlaca: { restricted: boolean; message: string | null } | null = { restricted: false, message: null },
) {
  let current = p;
  const identity = { ensureDriver: jest.fn(async () => current) };
  const drivers = {
    transitionStatus: jest.fn(async (_id: string, from: string[], data: any) => {
      if (!from.includes(current.status)) return false;
      current = { ...current, ...data };
      return true;
    }),
    findWithKyc: jest.fn(async () => ({ ...current, kyc: null })),
    update: jest.fn(),
  };
  const kyc = {
    getStatus: jest.fn(async () => kycStatus),
    expiredRequiredDocuments: jest.fn(async () => expired),
  };
  const redis = { set: jest.fn(), del: jest.fn(), zrem: jest.fn() };
  const rabbitmq = { publish: jest.fn() };
  const catalog = { picoPlaca: jest.fn(async () => picoPlaca) };
  const service = new AvailabilityService(
    identity as never,
    drivers as never,
    kyc as never,
    redis as never,
    rabbitmq as never,
    {
      access: (p: DriverProfile) => computeAccess(p, 25),
      accessWithDebt: async (p: DriverProfile) => computeAccess(p, 25),
    } as never,
    catalog as never,
  );
  return { service, drivers, redis, rabbitmq, catalog, get current() { return current; } };
}

const errorType = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return ((e as HttpException).getResponse() as { type: string }).type;
  }
  return 'NO_ERROR';
};

describe('AvailabilityService', () => {
  it('goes online: DB status, availability marker and driver.online event', async () => {
    const ctx = setup(profile());
    const res = await ctx.service.goOnline(user);
    expect(res.isOnline).toBe(true);
    expect(ctx.current.status).toBe('ONLINE');
    expect(ctx.redis.set).toHaveBeenCalledWith(availabilityKey(DRIVER_ID), expect.any(String), expect.any(Number));
    expect(ctx.rabbitmq.publish).toHaveBeenCalledWith('driver.online', expect.objectContaining({ driverId: DRIVER_ID }));
  });

  it('going online twice is idempotent (single event)', async () => {
    const ctx = setup(profile({ status: 'ONLINE', onlineSince: new Date() }));
    await ctx.service.goOnline(user);
    expect(ctx.rabbitmq.publish).not.toHaveBeenCalled();
  });

  it('rejects going online without approved KYC', async () => {
    const ctx = setup(profile(), 'PENDING');
    expect(await errorType(ctx.service.goOnline(user))).toBe('KYC_NOT_APPROVED');
    expect(ctx.drivers.transitionStatus).not.toHaveBeenCalled();
  });

  it('rejects going online with expired required documents', async () => {
    const ctx = setup(profile(), 'APPROVED', ['LICENSE']);
    expect(await errorType(ctx.service.goOnline(user))).toBe('DOCUMENTS_EXPIRED');
  });

  it('rejects going online during pico y placa, with the reason', async () => {
    const msg = 'Pico y placa: tu vehículo PBA-1231 (termina en 1) no puede circular hoy de 06:00 a 09:30.';
    const ctx = setup(profile(), 'APPROVED', [], { restricted: true, message: msg });
    const err = await ctx.service.goOnline(user).catch((e: HttpException) => e.getResponse() as { type: string; detail: string });
    expect(err).toMatchObject({ type: 'PICO_Y_PLACA', detail: msg });
    expect(ctx.drivers.transitionStatus).not.toHaveBeenCalled();
  });

  it('goes online when catalog cannot be reached (pico y placa fails open)', async () => {
    const ctx = setup(profile(), 'APPROVED', [], null);
    expect(await errorType(ctx.service.goOnline(user))).toBe('NO_ERROR');
  });

  it('rejects going online with the monthly subscription unpaid', async () => {
    const ctx = setup(profile({ subscriptionPaidThrough: '2020-01' }));
    expect(await errorType(ctx.service.goOnline(user))).toBe('DRIVER_ACCESS_BLOCKED');
    expect(ctx.drivers.transitionStatus).not.toHaveBeenCalled();
  });

  it('rejects going online while blocked by the administration, with its message', async () => {
    const ctx = setup(profile({ blockReason: 'ADMINISTRATIVE', blockMessage: 'Falta firmar el contrato.' }));
    const err = await ctx.service.goOnline(user).catch((e: HttpException) => e.getResponse() as { type: string; detail: string });
    expect(err).toMatchObject({ type: 'DRIVER_ACCESS_BLOCKED', detail: 'Falta firmar el contrato.' });
  });

  it('enforceAccess disconnects a connected driver that got blocked, never mid-trip', async () => {
    const blocked = { blockReason: 'PAYMENT_PENDING', blockMessage: 'Debes la suscripción.' };
    const online = setup(profile({ status: 'ONLINE', ...blocked }));
    expect(await online.service.enforceAccess(DRIVER_ID)).toBe(true);
    expect(online.drivers.transitionStatus).toHaveBeenCalled();

    const onTrip = setup(profile({ status: 'ON_TRIP', ...blocked }));
    expect(await onTrip.service.enforceAccess(DRIVER_ID)).toBe(false);
    expect(onTrip.drivers.transitionStatus).not.toHaveBeenCalled();

    const fine = setup(profile({ status: 'ONLINE' }));
    expect(await fine.service.enforceAccess(DRIVER_ID)).toBe(false);
  });

  it('rejects suspended accounts and pending deletions', async () => {
    expect(await errorType(setup(profile({ accountStatus: 'SUSPENDED' })).service.goOnline(user))).toBe('ACCOUNT_SUSPENDED');
    expect(await errorType(setup(profile({ deletionRequestedAt: new Date() })).service.goOnline(user))).toBe(
      'ACCOUNT_DELETION_PENDING',
    );
  });

  it('going offline removes the driver from the dispatch geo index immediately', async () => {
    const ctx = setup(profile({ status: 'ONLINE', onlineSince: new Date() }));
    const res = await ctx.service.goOffline(user);
    expect(res.isOnline).toBe(false);
    expect(ctx.redis.zrem).toHaveBeenCalledWith(GEO_ONLINE_KEY, DRIVER_ID);
    expect(ctx.redis.del).toHaveBeenCalledWith(locationStatusKey(DRIVER_ID));
    expect(ctx.redis.del).toHaveBeenCalledWith(availabilityKey(DRIVER_ID));
    expect(ctx.rabbitmq.publish).toHaveBeenCalledWith(
      'driver.offline',
      expect.objectContaining({ driverId: DRIVER_ID, reason: 'DRIVER_REQUEST' }),
    );
  });

  it('cannot go offline during a trip', async () => {
    const ctx = setup(profile({ status: 'ON_TRIP' }));
    expect(await errorType(ctx.service.goOffline(user))).toBe('DRIVER_ON_TRIP');
  });

  it('setOffline on an already offline driver publishes nothing', async () => {
    const ctx = setup(profile());
    expect(await ctx.service.setOffline(DRIVER_ID, 'NO_LOCATION_PINGS')).toBe(false);
    expect(ctx.rabbitmq.publish).not.toHaveBeenCalled();
    // location-service already cleaned its geo index for ping-TTL expiry
    expect(ctx.redis.zrem).not.toHaveBeenCalled();
  });

  describe('handleGpsTimeout (location.driver_went_offline)', () => {
    const gap = { lastSeenAt: '2026-11-18T10:00:00.000Z', lat: -0.18, lng: -78.46 };

    it('idle ONLINE driver goes OFFLINE (availability removed, driver.offline published)', async () => {
      const ctx = setup(profile({ status: 'ONLINE', onlineSince: new Date() }));
      expect(await ctx.service.handleGpsTimeout({ driverId: DRIVER_ID, ...gap })).toBe('OFFLINE');
      expect(ctx.current.status).toBe('OFFLINE');
      expect(ctx.redis.del).toHaveBeenCalledWith(availabilityKey(DRIVER_ID));
      expect(ctx.rabbitmq.publish).toHaveBeenCalledWith(
        'driver.offline',
        expect.objectContaining({ driverId: DRIVER_ID, reason: 'NO_LOCATION_PINGS' }),
      );
      expect(ctx.redis.zrem).not.toHaveBeenCalled();
    });

    it('ON_TRIP driver keeps status and availability; the gap is recorded', async () => {
      const ctx = setup(profile({ status: 'ON_TRIP', onlineSince: new Date() }));
      expect(await ctx.service.handleGpsTimeout({ driverId: DRIVER_ID, ...gap })).toBe('TRIP_KEPT');
      expect(ctx.current.status).toBe('ON_TRIP');
      expect(ctx.redis.del).not.toHaveBeenCalled();
      expect(ctx.rabbitmq.publish).not.toHaveBeenCalled();
      expect(ctx.drivers.update).toHaveBeenCalledWith(
        DRIVER_ID,
        expect.objectContaining({ lastSeenAt: new Date(gap.lastSeenAt) }),
      );
    });

    it('event with tripInstanceId / requestId keeps an ONLINE driver online', async () => {
      for (const ref of [{ tripInstanceId: 'trip-1' }, { requestId: 'req-1' }]) {
        const ctx = setup(profile({ status: 'ONLINE', onlineSince: new Date() }));
        expect(await ctx.service.handleGpsTimeout({ driverId: DRIVER_ID, ...ref, ...gap })).toBe('TRIP_KEPT');
        expect(ctx.drivers.transitionStatus).not.toHaveBeenCalled();
        expect(ctx.current.status).toBe('ONLINE');
        expect(ctx.redis.del).not.toHaveBeenCalled();
        expect(ctx.rabbitmq.publish).not.toHaveBeenCalled();
      }
    });

    it('already OFFLINE driver: no-op', async () => {
      const ctx = setup(profile());
      expect(await ctx.service.handleGpsTimeout({ driverId: DRIVER_ID })).toBe('NOOP');
      expect(ctx.rabbitmq.publish).not.toHaveBeenCalled();
    });
  });
});
