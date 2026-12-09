import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { DriverOnlineStatus, DriverProfile, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { conflict, forbidden } from '../../common/errors';
import { SubscriptionService } from './subscription.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { IdentityService } from '../profiles/identity.service';
import { DriversRepository } from './drivers.repository';
import { KycService } from './kyc.service';
import { CatalogClient } from '../../clients/catalog.client';

/**
 * Redis keys shared with location-service (same Redis instance):
 *  - drivers:online         GEO set fed by location pings; dispatch-service
 *                           finds candidates via location-service GEOSEARCH
 *  - driver:status:{id}     last ping (TTL 30 s); missing ⇒ not dispatchable
 * Owned by user-service:
 *  - driver:availability:{id}  JSON marker present while the driver chose to
 *                              be ONLINE (intended gate for location pings)
 */
export const GEO_ONLINE_KEY = 'drivers:online';
export const locationStatusKey = (id: string) => `driver:status:${id}`;
export const availabilityKey = (id: string) => `driver:availability:${id}`;
const AVAILABILITY_TTL_SECONDS = 12 * 60 * 60;

export type OfflineReason =
  | 'DRIVER_REQUEST'
  | 'NO_LOCATION_PINGS'
  | 'ACCOUNT_SUSPENDED'
  | 'ACCOUNT_DELETION'
  | 'KYC_REVOKED'
  | 'ACCESS_BLOCKED'
  | 'PICO_Y_PLACA'
  | 'ADMIN';

const ONLINE_STATES: DriverOnlineStatus[] = ['ONLINE', 'ON_TRIP', 'ON_BREAK'];

/** Payload of location.events/location.driver_went_offline (unwrapped from the Go envelope). */
export interface GpsTimeoutEvent {
  driverId: string;
  tripInstanceId?: string;
  requestId?: string;
  lastSeenAt?: string;
  lat?: number;
  lng?: number;
}

/** How often connected drivers are re-checked against their app access. */
const ACCESS_SWEEP_MS = 5 * 60 * 1000;
/** Pico y placa starts at a fixed time: check connected drivers every minute. */
const PICO_PLACA_SWEEP_MS = 60 * 1000;

@Injectable()
export class AvailabilityService implements OnModuleInit, OnModuleDestroy {
  private accessSweep?: NodeJS.Timeout;
  private picoPlacaSweep?: NodeJS.Timeout;

  onModuleInit() {
    // A subscription can expire (new month) or a block can be set while the
    // driver is connected: take them out of dispatch.
    this.accessSweep = setInterval(() => {
      this.enforceAccessAll().catch((e) => this.logger.warn(`Access sweep failed: ${String(e)}`));
    }, ACCESS_SWEEP_MS);
    this.accessSweep.unref?.();
    this.picoPlacaSweep = setInterval(() => {
      this.enforcePicoPlacaAll().catch((e) => this.logger.warn(`Pico y placa sweep failed: ${String(e)}`));
    }, PICO_PLACA_SWEEP_MS);
    this.picoPlacaSweep.unref?.();
  }

  onModuleDestroy() {
    if (this.accessSweep) clearInterval(this.accessSweep);
    if (this.picoPlacaSweep) clearInterval(this.picoPlacaSweep);
  }

  /**
   * Pico y placa: idle connected drivers whose plate is restricted now are
   * taken offline (no new offers). ON_TRIP is never touched: the trip ends
   * and the next sweep disconnects them.
   */
  async enforcePicoPlacaAll(): Promise<number> {
    const connected = await this.drivers.findByStatuses(['ONLINE', 'ON_BREAK']);
    let disconnected = 0;
    for (const p of connected) {
      const pp = await this.catalog.picoPlaca(p.id);
      if (pp?.restricted && (await this.setOffline(p.id, 'PICO_Y_PLACA'))) disconnected++;
    }
    if (disconnected) this.logger.log(`Pico y placa sweep: ${disconnected} driver(s) disconnected`);
    return disconnected;
  }

  /**
   * Disconnects the driver when the app access is disabled (subscription
   * unpaid / administrative block). A trip in progress is never cut: the
   * driver is disconnected by the next sweep once it ends.
   */
  async enforceAccess(driverId: string): Promise<boolean> {
    const profile = await this.drivers.findWithKyc(driverId);
    if (!profile || (profile.status !== 'ONLINE' && profile.status !== 'ON_BREAK')) return false;
    if ((await this.subscriptions.accessWithDebt(profile)).enabled) return false;
    return this.setOffline(driverId, 'ACCESS_BLOCKED');
  }

  /** Sweep of every connected driver (see onModuleInit). */
  async enforceAccessAll(): Promise<number> {
    const connected = await this.drivers.findByStatuses(['ONLINE', 'ON_BREAK']);
    let disconnected = 0;
    for (const p of connected) {
      if (!(await this.subscriptions.accessWithDebt(p)).enabled && (await this.setOffline(p.id, 'ACCESS_BLOCKED'))) {
        disconnected++;
      }
    }
    if (disconnected) this.logger.log(`Access sweep: ${disconnected} driver(s) disconnected`);
    return disconnected;
  }

  private readonly logger = new Logger(AvailabilityService.name);

  constructor(
    private readonly identity: IdentityService,
    private readonly drivers: DriversRepository,
    private readonly kyc: KycService,
    private readonly redis: RedisService,
    private readonly rabbitmq: RabbitMQService,
    private readonly subscriptions: SubscriptionService,
    private readonly catalog: CatalogClient,
  ) {}

  statusView(p: DriverProfile) {
    return {
      isOnline: p.status === 'ONLINE' || p.status === 'ON_TRIP',
      status: p.status,
      onlineSince: p.onlineSince?.toISOString() ?? null,
      lastSeenAt: p.lastSeenAt?.toISOString() ?? null,
      // Earnings / trips live in payment-service & booking/dispatch; not aggregated here yet.
      earningsToday: 0,
      tripsToday: 0,
    };
  }

  async getStatus(user: AuthUser) {
    const profile = await this.identity.ensureDriver(user);
    const kycStatus = await this.kyc.getStatus(profile.id);
    return {
      ...this.statusView(profile),
      kycStatus,
      canGoOnline: kycStatus === 'APPROVED' && profile.accountStatus === 'ACTIVE' && !profile.deletionRequestedAt,
    };
  }

  async goOnline(user: AuthUser) {
    const profile = await this.identity.ensureDriver(user);

    if (profile.accountStatus === 'SUSPENDED') {
      throw forbidden('ACCOUNT_SUSPENDED', 'Tu cuenta está suspendida. Contacta soporte.');
    }
    if (profile.deletionRequestedAt) {
      throw forbidden('ACCOUNT_DELETION_PENDING', 'Tu cuenta tiene una solicitud de eliminación pendiente');
    }
    // Monthly subscription unpaid or administrative block → the app is disabled.
    const access = await this.subscriptions.accessWithDebt(profile);
    if (!access.enabled) {
      throw forbidden('DRIVER_ACCESS_BLOCKED', access.message ?? 'Tu cuenta está bloqueada.');
    }
    const kycStatus = await this.kyc.getStatus(profile.id);
    if (kycStatus !== 'APPROVED') {
      throw forbidden('KYC_NOT_APPROVED', 'Tus documentos aún no han sido aprobados');
    }
    const expired = await this.kyc.expiredRequiredDocuments(profile.id);
    if (expired.length) {
      throw forbidden('DOCUMENTS_EXPIRED', `Documentos vencidos: ${expired.join(', ')}`);
    }
    // Pico y placa (Quito): the vehicle cannot circulate right now.
    const pp = await this.catalog.picoPlaca(profile.id);
    if (pp?.restricted) {
      throw forbidden('PICO_Y_PLACA', pp.message ?? 'Tu vehículo tiene pico y placa en este horario.');
    }

    const now = new Date();
    // OFFLINE → ONLINE; already ONLINE / ON_TRIP / ON_BREAK stay as they are (idempotent).
    await this.drivers.transitionStatus(profile.id, ['OFFLINE'], { status: 'ONLINE', onlineSince: now });
    const updated = (await this.drivers.findWithKyc(profile.id))!;

    await this.redis.set(
      availabilityKey(profile.id),
      JSON.stringify({
        driverId: profile.id,
        status: updated.status,
        vehicleId: updated.vehicleId,
        since: (updated.onlineSince ?? now).toISOString(),
      }),
      AVAILABILITY_TTL_SECONDS,
    );
    if (profile.status === 'OFFLINE') {
      await this.rabbitmq.publish('driver.online', {
        driverId: profile.id,
        vehicleId: updated.vehicleId,
        at: now.toISOString(),
      });
    }
    return this.statusView(updated);
  }

  async goOffline(user: AuthUser) {
    const profile = await this.identity.ensureDriver(user);
    if (profile.status === 'ON_TRIP') {
      throw conflict('DRIVER_ON_TRIP', 'No puedes desconectarte durante un viaje en curso');
    }
    await this.setOffline(profile.id, 'DRIVER_REQUEST');
    return this.statusView((await this.drivers.findWithKyc(profile.id))!);
  }

  /**
   * Takes the driver out of dispatch immediately: DB status OFFLINE, removes
   * the availability marker and the location-service geo entry / ping status
   * (exactly what location-service's offline detector does on TTL expiry).
   * Returns false when the driver was already offline.
   */
  async setOffline(driverId: string, reason: OfflineReason): Promise<boolean> {
    const changed = await this.drivers.transitionStatus(driverId, ONLINE_STATES, {
      status: 'OFFLINE',
      onlineSince: null,
    });
    await this.redis.del(availabilityKey(driverId));
    if (reason !== 'NO_LOCATION_PINGS') {
      await this.redis.zrem(GEO_ONLINE_KEY, driverId);
      await this.redis.del(locationStatusKey(driverId));
    }
    if (changed) {
      await this.rabbitmq.publish('driver.offline', {
        driverId,
        reason,
        at: new Date().toISOString(),
      });
      this.logger.log(`Driver ${driverId} offline (${reason})`);
    }
    return changed;
  }

  /**
   * location-service `location.driver_went_offline` (reason GPS_TTL_EXPIRED).
   * A GPS gap must not end an active trip: when the driver is ON_TRIP or the
   * event references a trip / dispatch request, status and the availability
   * marker are kept and only the gap is recorded (booking-service handles the
   * trip consequences via `driver.gps_timeout`, docs 5E). An idle ONLINE /
   * ON_BREAK driver is taken OFFLINE. The idle check is a compare-and-set,
   * so a driver that starts a trip concurrently is never knocked offline.
   */
  async handleGpsTimeout(e: GpsTimeoutEvent): Promise<'TRIP_KEPT' | 'OFFLINE' | 'NOOP'> {
    const tripRef = e.tripInstanceId || e.requestId;
    if (tripRef) {
      await this.recordGpsGap(e, `trip ${tripRef}`);
      return 'TRIP_KEPT';
    }
    const changed = await this.drivers.transitionStatus(e.driverId, ['ONLINE', 'ON_BREAK'], {
      status: 'OFFLINE',
      onlineSince: null,
    });
    if (changed) {
      // location-service already removed the driver from its geo index.
      await this.redis.del(availabilityKey(e.driverId));
      await this.rabbitmq.publish('driver.offline', {
        driverId: e.driverId,
        reason: 'NO_LOCATION_PINGS',
        at: new Date().toISOString(),
      });
      this.logger.log(`Driver ${e.driverId} offline (NO_LOCATION_PINGS)`);
      return 'OFFLINE';
    }
    const current = await this.drivers.findWithKyc(e.driverId);
    if (current?.status === 'ON_TRIP') {
      await this.recordGpsGap(e, 'status ON_TRIP');
      return 'TRIP_KEPT';
    }
    return 'NOOP';
  }

  private async recordGpsGap(e: GpsTimeoutEvent, context: string): Promise<void> {
    this.logger.warn(
      `GPS gap for driver ${e.driverId} (${context}); keeping status. lastSeenAt=${e.lastSeenAt ?? 'n/a'}`,
    );
    const lastSeen = e.lastSeenAt ? new Date(e.lastSeenAt) : null;
    const validCoords =
      Number.isFinite(e.lat) && Number.isFinite(e.lng) &&
      Math.abs(e.lat as number) <= 90 && Math.abs(e.lng as number) <= 180;
    const data: Prisma.DriverProfileUpdateInput = {};
    if (lastSeen && !isNaN(lastSeen.getTime())) data.lastSeenAt = lastSeen;
    if (validCoords) {
      data.lastLatitude = new Prisma.Decimal((e.lat as number).toFixed(6));
      data.lastLongitude = new Prisma.Decimal((e.lng as number).toFixed(6));
    }
    if (Object.keys(data).length) {
      try {
        await this.drivers.update(e.driverId, data);
      } catch {
        // unknown driver profile: nothing to record
      }
    }
  }

  /** Staff / internal operational status change (spec PATCH /users/drivers/{id}/status). */
  async setOperationalStatus(driverId: string, status: DriverOnlineStatus) {
    if (status === 'OFFLINE') {
      await this.setOffline(driverId, 'ADMIN');
    } else {
      const current = await this.drivers.findWithKyc(driverId);
      await this.drivers.update(driverId, {
        status,
        onlineSince: current?.onlineSince ?? new Date(),
      });
      await this.redis.set(
        availabilityKey(driverId),
        JSON.stringify({ driverId, status, vehicleId: current?.vehicleId ?? null, since: new Date().toISOString() }),
        AVAILABILITY_TTL_SECONDS,
      );
      await this.rabbitmq.publish('driver.status_changed', {
        driverId,
        oldStatus: current?.status ?? null,
        newStatus: status,
        at: new Date().toISOString(),
      });
    }
  }
}
