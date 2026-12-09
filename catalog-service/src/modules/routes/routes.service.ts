import { Injectable, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RouteStatus } from '@prisma/client';
import { RoutesRepository } from './routes.repository';
import { PostgisService } from '../../infrastructure/postgis/postgis.service';
import { CacheService } from '../../infrastructure/redis/cache.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { CreateRouteDto } from './dto/create-route.dto';
import { UpdateRouteDto } from './dto/update-route.dto';
import { SearchRoutesDto } from './dto/search-routes.dto';
import { UpdatePolylineDto } from './dto/update-polyline.dto';
import { NearbyRoutesDto } from './dto/nearby-routes.dto';
import { TextSearchRoutesDto } from './dto/text-search-routes.dto';
import { toStopResponse } from '../stops/stop.mapper';

@Injectable()
export class RoutesService {
  private readonly logger = new Logger(RoutesService.name);
  private readonly cacheListTtl: number;
  private readonly cacheDetailTtl: number;

  constructor(
    private readonly repo: RoutesRepository,
    private readonly postgis: PostgisService,
    private readonly cache: CacheService,
    private readonly rabbitmq: RabbitMQService,
    private readonly config: ConfigService,
  ) {
    this.cacheListTtl = this.config.getOrThrow<number>('CACHE_ROUTES_LIST_TTL');
    this.cacheDetailTtl = this.config.getOrThrow<number>('CACHE_ROUTE_DETAIL_TTL');
  }

  async search(dto: SearchRoutesDto) {
    const page = dto.page || 1;
    const perPage = dto.perPage || 20;
    const cacheKey = `routes:list:${this.cache.hashParams(dto as unknown as Record<string, unknown>)}`;

    return this.cache.getOrSet(cacheKey, this.cacheListTtl, async () => {
      let routeIds: string[] | undefined;

      if (dto.lat !== undefined && dto.lng !== undefined) {
        const radiusMeters = (dto.radiusKm || 2) * 1000;
        routeIds = await this.postgis.findRoutesNearPoint(dto.lat, dto.lng, radiusMeters);
        if (routeIds.length === 0) {
          return { data: [], meta: { total: 0, page, perPage, totalPages: 0 } };
        }
      }

      const where: Record<string, unknown> = { status: RouteStatus.ACTIVE };
      if (routeIds) where['id'] = { in: routeIds };
      if (dto.destination) {
        where['destinationName'] = { contains: dto.destination, mode: 'insensitive' };
      }

      const { data, total } = await this.repo.findMany({
        where,
        skip: (page - 1) * perPage,
        take: perPage,
        orderBy: { name: 'asc' },
      });

      return {
        data: data.map((r) => this.toSummary(r)),
        meta: { total, page, perPage, totalPages: Math.ceil(total / perPage) },
      };
    });
  }

  /**
   * Passenger app: ACTIVE routes whose polyline or any stop is within
   * `radiusKm` of the point, closest first. Each item carries `distanceMeters`.
   */
  async nearby(dto: NearbyRoutesDto) {
    const radiusKm = dto.radiusKm ?? 5;
    const limit = dto.limit ?? 20;
    const cacheKey = `routes:list:nearby:${this.cache.hashParams({
      lat: Number(dto.lat.toFixed(4)),
      lng: Number(dto.lng.toFixed(4)),
      radiusKm,
      limit,
    })}`;

    return this.cache.getOrSet(cacheKey, this.cacheListTtl, async () => {
      const hits = await this.postgis.findActiveRoutesNear(
        dto.lat,
        dto.lng,
        radiusKm * 1000,
        limit,
      );
      if (hits.length === 0) {
        return { data: [], meta: { total: 0, lat: dto.lat, lng: dto.lng, radiusKm } };
      }

      const routes = await this.repo.findByIds(hits.map((h) => h.routeId));
      const byId = new Map(routes.map((r) => [r.id, r]));
      const data = hits
        .filter((h) => byId.has(h.routeId))
        .map((h) => ({
          ...this.toSummary(byId.get(h.routeId) as unknown as Record<string, unknown>),
          distanceMeters: h.distanceMeters,
        }));

      return { data, meta: { total: data.length, lat: dto.lat, lng: dto.lng, radiusKm } };
    });
  }

  /**
   * Passenger app free-text search over ACTIVE routes: name, short name,
   * origin, destination, description and stop names (case-insensitive).
   */
  async textSearch(dto: TextSearchRoutesDto) {
    const page = dto.page || 1;
    const perPage = dto.perPage || 20;
    const q = dto.q.trim();
    const cacheKey = `routes:list:search:${this.cache.hashParams({ q: q.toLowerCase(), page, perPage })}`;

    return this.cache.getOrSet(cacheKey, this.cacheListTtl, async () => {
      const contains = { contains: q, mode: 'insensitive' as const };
      const where = {
        status: RouteStatus.ACTIVE,
        OR: [
          { name: contains },
          { shortName: contains },
          { originName: contains },
          { destinationName: contains },
          { description: contains },
          { stops: { some: { name: contains } } },
        ],
      };

      const { data, total } = await this.repo.findMany({
        where,
        skip: (page - 1) * perPage,
        take: perPage,
        orderBy: { name: 'asc' },
      });

      return {
        data: data.map((r) => this.toSummary(r)),
        meta: { total, page, perPage, totalPages: Math.ceil(total / perPage) },
      };
    });
  }

  async getById(id: string) {
    const cacheKey = `routes:detail:${id}`;

    return this.cache.getOrSet(cacheKey, this.cacheDetailTtl, async () => {
      const route = await this.repo.findByIdWithStops(id);
      if (!route) this.throwNotFound(id);

      const polyline = await this.postgis.getPolyline(id);
      const stops = (route!.stops ?? []) as unknown as Array<Record<string, unknown>>;

      return {
        ...this.toDetail(route!),
        stops: stops.map((st) => toStopResponse(st)),
        polyline: polyline?.polylineEncoded || null,
        waypoints: polyline?.waypoints || [],
      };
    });
  }

  async create(dto: CreateRouteDto) {
    const route = await this.repo.create({
      name: dto.name,
      shortName: dto.shortName,
      pricePerSeat: dto.pricePerSeat,
      minPassengers: dto.minPassengers ?? null,
      description: dto.description,
      originName: dto.originName || 'Por definir',
      destinationName: dto.destinationName || 'Por definir',
      category: dto.categoryId ? { connect: { id: dto.categoryId } } : undefined,
      status: RouteStatus.DRAFT,
    });

    if (dto.waypoints && dto.waypoints.length >= 2) {
      await this.postgis.upsertPolyline(route.id, '', dto.waypoints);
    }

    await this.invalidateRouteCache();
    await this.rabbitmq.publish('route.created', { routeId: route.id, name: route.name });

    return this.toDetail(route);
  }

  async update(id: string, dto: UpdateRouteDto) {
    const existing = await this.repo.findById(id);
    if (!existing) this.throwNotFound(id);

    const updateData: Record<string, unknown> = {};
    if (dto.name !== undefined) updateData['name'] = dto.name;
    if (dto.description !== undefined) updateData['description'] = dto.description;
    if (dto.shortName !== undefined) updateData['shortName'] = dto.shortName || null;
    if (dto.pricePerSeat !== undefined) updateData['pricePerSeat'] = dto.pricePerSeat;
    if (dto.minPassengers !== undefined) updateData['minPassengers'] = dto.minPassengers;
    if (dto.originName !== undefined) updateData['originName'] = dto.originName;
    if (dto.destinationName !== undefined) updateData['destinationName'] = dto.destinationName;
    if (dto.distanceKm !== undefined) updateData['distanceKm'] = dto.distanceKm;
    if (dto.estimatedDurationMin !== undefined) updateData['estimatedDurationMin'] = dto.estimatedDurationMin;
    if (dto.categoryId !== undefined) updateData['category'] = { connect: { id: dto.categoryId } };
    if (dto.active !== undefined) {
      updateData['status'] = dto.active ? RouteStatus.ACTIVE : RouteStatus.INACTIVE;
    }

    const route = await this.repo.update(id, updateData);

    await this.invalidateRouteCache(id);
    await this.rabbitmq.publish('route.updated', { routeId: id });

    return this.toDetail(route);
  }

  async updatePolyline(id: string, dto: UpdatePolylineDto) {
    const existing = await this.repo.findById(id);
    if (!existing) this.throwNotFound(id);

    await this.postgis.upsertPolyline(id, dto.polylineEncoded, dto.waypoints);
    await this.invalidateRouteCache(id);

    return { routeId: id, polylineUpdated: true };
  }

  async delete(id: string) {
    const existing = await this.repo.findById(id);
    if (!existing) this.throwNotFound(id);

    await this.repo.delete(id);
    await this.invalidateRouteCache(id);
    await this.rabbitmq.publish('route.deleted', { routeId: id });
  }

  private async invalidateRouteCache(routeId?: string): Promise<void> {
    await this.cache.invalidate('routes:list:*');
    if (routeId) {
      await this.cache.invalidate(`routes:detail:${routeId}`);
      await this.cache.invalidate(`routes:stops:${routeId}`);
    }
  }

  private throwNotFound(id: string): never {
    throw new HttpException(
      {
        type: 'ROUTE_NOT_FOUND',
        title: 'Ruta no encontrada',
        status: 404,
        detail: `No se encontró la ruta con id ${id}`,
        instance: `/api/v1/routes/${id}`,
      },
      HttpStatus.NOT_FOUND,
    );
  }

  private toSummary(route: Record<string, unknown>) {
    const cat = route['category'] as Record<string, unknown> | null;
    const count = route['_count'] as { stops?: number } | undefined;
    const price = route['pricePerSeat'];
    return {
      id: route['id'],
      name: route['name'],
      shortName: route['shortName'] ?? null,
      originName: route['originName'],
      destinationName: route['destinationName'],
      distanceKm: route['distanceKm'],
      estimatedDurationMin: route['estimatedDurationMin'],
      pricePerSeat: price === null || price === undefined ? null : Number(price),
      minPassengers: (route['minPassengers'] as number | null | undefined) ?? null,
      categoryId: route['categoryId'] ?? null,
      categoryName: cat ? cat['name'] : null,
      category: cat ? { id: cat['id'], name: cat['name'], icon: cat['icon'] } : null,
      stopsCount: count?.stops ?? (Array.isArray(route['stops']) ? (route['stops'] as unknown[]).length : null),
      status: route['status'],
      active: route['status'] === 'ACTIVE',
    };
  }

  private toDetail(route: Record<string, unknown>) {
    return {
      ...this.toSummary(route),
      description: route['description'],
      createdAt: route['createdAt'],
      updatedAt: route['updatedAt'],
    };
  }
}
