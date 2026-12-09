import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { DriverOnlineStatus, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { notFound, ProblemException } from '../../common/errors';
import { SubscriptionService } from './subscription.service';
import { Role } from '../../common/roles';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { PublicUrlService } from '../../infrastructure/storage/public-url.service';
import { CatalogClient, CatalogVehicle } from '../../clients/catalog.client';
import { NotificationClient } from '../../clients/notification.client';
import { IdentityService } from '../profiles/identity.service';
import { AvatarService } from '../profiles/avatar.service';
import { ProfilesRepository } from '../profiles/profiles.repository';
import {
  EMPTY_VEHICLE,
  toDriverDto,
  VehicleSummary,
} from '../profiles/profile.mapper';
import {
  FcmTokenDto,
  UpdateDriverProfileDto,
  UpdateRatingDto,
} from '../profiles/dto/profile.dto';
import { DriversRepository, DriverWithKyc } from './drivers.repository';
import { ListDriversQueryDto } from './dto/driver.dto';

/** Short cache for a driver's own vehicle (GET /drivers/me is called often). */
const VEHICLE_CACHE_MS = 30_000;

@Injectable()
export class DriversService {
  private readonly logger = new Logger(DriversService.name);
  private readonly vehicleCache = new Map<string, { value: CatalogVehicle | null; at: number }>();

  constructor(
    private readonly identity: IdentityService,
    private readonly profiles: ProfilesRepository,
    private readonly drivers: DriversRepository,
    private readonly avatars: AvatarService,
    private readonly catalog: CatalogClient,
    private readonly notifications: NotificationClient,
    private readonly rabbitmq: RabbitMQService,
    private readonly urls: PublicUrlService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  private url = (u: string | null | undefined) => this.urls.toPublic(u);

  private async dto(driver: DriverWithKyc, caller: AuthUser) {
    const vehicle = await this.vehicleSummary(driver.id, caller);
    return {
      ...toDriverDto(driver, driver.kyc?.status ?? 'PENDING', this.url, {
        ...vehicle,
        vehicleId: vehicle.vehicleId ?? driver.vehicleId,
      }),
      // Monthly subscription + administrative block → driver app access.
      subscriptionPaidThrough: driver.subscriptionPaidThrough ?? null,
      monthlyFee: this.subscriptions.monthlyFee,
      billingMode: this.subscriptions.billingMode(driver),
      access: await this.subscriptions.accessWithDebt(driver),
    };
  }

  private async loadOrThrow(id: string): Promise<DriverWithKyc> {
    const driver = await this.drivers.findWithKyc(id);
    if (!driver) {
      throw notFound('PROFILE_NOT_FOUND', `No se encontró un perfil de conductor con ID ${id}`);
    }
    return driver;
  }

  // ── self-service (ruky_driver) ──

  async getMe(user: AuthUser) {
    await this.identity.ensureDriver(user);
    return this.dto(await this.loadOrThrow(user.userId), user);
  }

  async updateMe(user: AuthUser, input: UpdateDriverProfileDto) {
    await this.identity.ensureDriver(user);
    const data: Prisma.DriverProfileUpdateInput = {};
    if (input.firstName !== undefined) data.firstName = input.firstName.trim();
    if (input.lastName !== undefined) data.lastName = input.lastName.trim();
    if (input.email !== undefined) data.email = input.email.trim().toLowerCase();
    if (input.bio !== undefined) data.bio = input.bio;
    if (input.bloodType !== undefined) data.bloodType = input.bloodType || null;
    if (input.birthday !== undefined) data.birthday = input.birthday || null;
    if (input.licenseNumber !== undefined) data.licenseNumber = input.licenseNumber.trim();
    if (input.licenseExpiry !== undefined) data.licenseExpiry = new Date(`${input.licenseExpiry}T00:00:00Z`);

    const updated = await this.profiles.updateDriver(user.userId, data);
    await this.rabbitmq.publish('user.profile_updated', {
      userId: updated.id,
      role: 'DRIVER',
      firstName: updated.firstName,
      lastName: updated.lastName,
      email: updated.email,
      avatarUrl: updated.avatarUrl,
    });
    return this.dto(await this.loadOrThrow(user.userId), user);
  }

  async uploadAvatar(user: AuthUser, buffer: Buffer): Promise<{ avatarUrl: string }> {
    const profile = await this.identity.ensureDriver(user);
    const url = await this.avatars.replaceAvatar('driver', user.userId, profile.avatarUrl, buffer);
    await this.rabbitmq.publish('user.profile_updated', {
      userId: user.userId,
      role: 'DRIVER',
      avatarUrl: url,
    });
    return { avatarUrl: this.url(url)! };
  }

  async registerFcmToken(user: AuthUser, input: FcmTokenDto): Promise<void> {
    await this.identity.ensureDriver(user);
    await this.profiles.updateDriver(user.userId, {
      notificationPushToken: input.token,
      pushPlatform: input.platform ?? null,
    });
    await this.notifications.registerDeviceToken({
      userId: user.userId,
      token: input.token,
      platform: input.platform,
      app: 'DRIVER',
    });
  }

  /** ruky_driver `Vehicle.fromJson` contract (catalog GET /api/v1/vehicles/me). */
  async getMyVehicle(user: AuthUser) {
    await this.identity.ensureDriver(user);
    let vehicle: CatalogVehicle | null;
    try {
      vehicle = await this.catalog.getMyVehicle(user.token);
    } catch (error) {
      this.logger.warn(`Vehicle lookup failed for ${user.userId}: ${(error as Error).message}`);
      throw new ProblemException(
        HttpStatus.BAD_GATEWAY,
        'CATALOG_UNAVAILABLE',
        'Servicio no disponible',
        'No se pudo consultar el vehículo asignado',
      );
    }
    if (!vehicle) {
      throw notFound('VEHICLE_NOT_ASSIGNED', 'No tienes un vehículo asignado');
    }
    const vehicleId = vehicle.vehicleId ?? vehicle.id;
    await this.rememberVehicleId(user.userId, vehicleId);
    const categoryName = await this.catalog.getCategoryName(vehicle.categoryId);
    return {
      id: vehicleId,
      plate: vehicle.plate,
      vehiclePlate: vehicle.plate,
      brand: vehicle.brand,
      model: `${vehicle.brand} ${vehicle.model}`.trim(),
      year: vehicle.year,
      color: vehicle.color,
      capacity: vehicle.capacity,
      categoryId: vehicle.categoryId ?? '',
      categoryName: categoryName ?? '',
      status: vehicle.status,
      photoUrl: vehicle.photoUrl,
      soatExpiresAt: vehicle.soatExpiresAt,
      rtmExpiresAt: vehicle.rtmExpiresAt,
    };
  }

  /**
   * Best-effort vehicle enrichment for driver DTOs; never throws (profile
   * reads must not depend on catalog-service). The driver's own profile uses
   * GET /vehicles/me with the driver's token; staff / SERVICE views use
   * GET /vehicles/by-driver/:id with user-service's SERVICE token.
   */
  private async vehicleSummary(driverId: string, caller: AuthUser): Promise<VehicleSummary> {
    const self = caller.role === Role.DRIVER && caller.userId === driverId;
    // Staff views must reflect assignments immediately: cache only self lookups.
    const cached = self ? this.vehicleCache.get(driverId) : undefined;
    let vehicle: CatalogVehicle | null;
    if (cached && Date.now() - cached.at < VEHICLE_CACHE_MS) {
      vehicle = cached.value;
    } else {
      try {
        vehicle = self
          ? await this.catalog.getMyVehicle(caller.token)
          : await this.catalog.getVehicleByDriver(driverId);
        if (self) {
          if (this.vehicleCache.size > 5000) this.vehicleCache.clear();
          this.vehicleCache.set(driverId, { value: vehicle, at: Date.now() });
        }
      } catch (error) {
        this.logger.warn(`Vehicle lookup failed for ${driverId}: ${(error as Error).message}`);
        return EMPTY_VEHICLE;
      }
    }
    if (!vehicle) return EMPTY_VEHICLE;
    const vehicleId = vehicle.vehicleId ?? vehicle.id;
    await this.rememberVehicleId(driverId, vehicleId);
    return {
      vehicleId,
      vehiclePlate: vehicle.plate,
      vehicleModel: `${vehicle.brand} ${vehicle.model}`.trim(),
      categoryId: vehicle.categoryId,
      categoryName: await this.catalog.getCategoryName(vehicle.categoryId),
    };
  }

  private async rememberVehicleId(driverId: string, vehicleId: string) {
    try {
      await this.drivers.update(driverId, { vehicleId });
    } catch {
      // profile may not exist (staff lookups); ignore
    }
  }

  // ── staff / internal ──

  async list(query: ListDriversQueryDto, caller: AuthUser) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const { rows, total } = await this.drivers.list({
      page,
      limit,
      search: query.search,
      status: query.status,
      kycStatus: query.kycStatus,
      onlineStatus: query.onlineStatus,
      sortField: query.sortField,
      sortDir: query.sortDir,
    });
    // Vehicle enrichment via catalog /vehicles/by-driver (SERVICE token), one call per row.
    const data = await Promise.all(rows.map((r) => this.dto(r, caller)));
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async getById(id: string, caller: AuthUser) {
    return this.dto(await this.loadOrThrow(id), caller);
  }

  async setRating(id: string, input: UpdateRatingDto, caller: AuthUser) {
    await this.loadOrThrow(id);
    await this.drivers.update(id, {
      rating: new Prisma.Decimal(input.rating.toFixed(2)),
      ...(input.totalTrips !== undefined ? { totalTrips: input.totalTrips } : {}),
    });
    return this.dto(await this.loadOrThrow(id), caller);
  }

  async countByStatus(status: DriverOnlineStatus) {
    return { status, count: await this.drivers.countByStatus(status) };
  }

  async ensureExists(id: string) {
    await this.loadOrThrow(id);
  }
}
