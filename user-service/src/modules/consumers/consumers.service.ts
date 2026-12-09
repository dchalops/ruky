import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { ProfilesRepository } from '../profiles/profiles.repository';
import { AvailabilityService } from '../drivers/availability.service';
import { ConsumersRepository } from './consumers.repository';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Events consumed by user-service:
 *  auth.events     user.registered              → pre-create the client/driver profile
 *  auth.events     user.status_changed          → mirror account status; suspended drivers go offline
 *  location.events location.driver_went_offline → GPS TTL expired: idle driver OFFLINE, on-trip driver kept
 *  rating.events   rating.created               → running average of received ratings
 */
@Injectable()
export class ConsumersService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ConsumersService.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly profiles: ProfilesRepository,
    private readonly repo: ConsumersRepository,
    private readonly availability: AvailabilityService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const bindings: [string, string, (p: Record<string, any>) => Promise<void>][] = [
      ['auth.events', 'user.registered', (p) => this.onUserRegistered(p)],
      ['auth.events', 'user.status_changed', (p) => this.onUserStatusChanged(p)],
      ['location.events', 'location.driver_went_offline', (p) => this.onDriverWentOffline(p)],
      ['rating.events', 'rating.created', (p) => this.onRatingCreated(p)],
    ];
    for (const [exchange, key, handler] of bindings) {
      try {
        await this.rabbitmq.subscribe(exchange, key, `user-service.${key}`, handler);
      } catch (error) {
        this.logger.error(`Could not subscribe to ${exchange}/${key}`, error as Error);
      }
    }
  }

  async onUserRegistered(p: Record<string, any>): Promise<void> {
    const userId = p.userId ?? p.user_id;
    if (!UUID_RE.test(String(userId))) return;
    const seed = { phone: p.phone ?? '' };
    if (p.role === 'DRIVER') {
      await this.profiles.createDriverIfAbsent(userId, seed);
    } else if (p.role === 'CLIENT') {
      await this.profiles.createClientIfAbsent(userId, seed);
    }
  }

  async onUserStatusChanged(p: Record<string, any>): Promise<void> {
    const userId = p.userId ?? p.user_id;
    const status = p.newStatus ?? p.new_status ?? p.status;
    if (!UUID_RE.test(String(userId)) || !status) return;
    await this.repo.setAccountStatus(userId, String(status));
    if ((status === 'SUSPENDED' || status === 'DELETED') && (await this.repo.isDriver(userId))) {
      await this.availability.setOffline(
        userId,
        status === 'SUSPENDED' ? 'ACCOUNT_SUSPENDED' : 'ACCOUNT_DELETION',
      );
    }
  }

  /** GPS TTL expired: idle drivers go OFFLINE; drivers on a trip keep their status. */
  async onDriverWentOffline(p: Record<string, any>): Promise<void> {
    const driverId = p.driverId ?? p.driver_id;
    if (!UUID_RE.test(String(driverId))) return;
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined);
    const num = (v: unknown) => (v === null || v === undefined || v === '' ? undefined : Number(v));
    await this.availability.handleGpsTimeout({
      driverId,
      tripInstanceId: str(p.tripInstanceId ?? p.trip_instance_id ?? p.tripId),
      requestId: str(p.requestId ?? p.request_id),
      lastSeenAt: str(p.lastSeenAt ?? p.last_seen_at ?? p.timestamp),
      lat: num(p.lat),
      lng: num(p.lng),
    });
  }

  async onRatingCreated(p: Record<string, any>): Promise<void> {
    const ratingId = p.ratingId ?? p.rating_id;
    const toUserId = p.toUserId ?? p.to_user_id;
    const roleRated = p.roleRated ?? p.role_rated;
    const score = Number(p.score);
    if (!ratingId || !UUID_RE.test(String(toUserId))) return;
    if (!Number.isFinite(score) || score < 1 || score > 5) return;
    if (roleRated !== 'DRIVER' && roleRated !== 'CLIENT') return;
    await this.repo.applyRating(roleRated, toUserId, score, `rating.created:${ratingId}`);
  }
}
