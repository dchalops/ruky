import { Injectable, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PostgisService } from '../../infrastructure/postgis/postgis.service';
import { CacheService } from '../../infrastructure/redis/cache.service';
import { CreateStopDto } from './dto/create-stop.dto';
import { UpdateStopDto } from './dto/update-stop.dto';
import { toStopResponse } from './stop.mapper';

const MAX_STOP_DISTANCE_METERS = 200;

@Injectable()
export class StopsService {
  private readonly cacheStopsTtl: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly postgis: PostgisService,
    private readonly cache: CacheService,
    private readonly config: ConfigService,
  ) {
    this.cacheStopsTtl = this.config.getOrThrow<number>('CACHE_ROUTE_STOPS_TTL');
  }

  async listByRoute(routeId: string) {
    const cacheKey = `routes:stops:${routeId}`;
    return this.cache.getOrSet(cacheKey, this.cacheStopsTtl, async () => {
      const stops = await this.prisma.stop.findMany({
        where: { routeId },
        orderBy: { sequence: 'asc' },
      });
      return stops.map((st) => toStopResponse(st as unknown as Record<string, unknown>));
    });
  }

  async create(routeId: string, dto: CreateStopDto) {
    await this.ensureRouteExists(routeId);
    await this.validateStopProximity(routeId, dto.lat, dto.lng);

    // Reorder: shift stops at or after the new sequence
    await this.prisma.stop.updateMany({
      where: { routeId, sequence: { gte: dto.sequence } },
      data: { sequence: { increment: 1 } },
    });

    const stop = await this.prisma.stop.create({
      data: {
        routeId,
        name: dto.name,
        sequence: dto.sequence,
        lat: dto.lat,
        lng: dto.lng,
        address: dto.address,
      },
    });

    await this.validateMinStops(routeId);
    await this.invalidateRouteCaches(routeId);

    return stop;
  }

  async update(routeId: string, stopId: string, dto: UpdateStopDto) {
    await this.ensureRouteExists(routeId);
    const existing = await this.prisma.stop.findFirst({
      where: { id: stopId, routeId },
    });
    if (!existing) {
      throw new HttpException(
        { type: 'STOP_NOT_FOUND', title: 'Parada no encontrada', status: 404, detail: `Stop ${stopId} no encontrado en ruta ${routeId}`, instance: `/api/v1/admin/routes/${routeId}/stops/${stopId}` },
        HttpStatus.NOT_FOUND,
      );
    }

    if (dto.lat !== undefined && dto.lng !== undefined) {
      await this.validateStopProximity(routeId, dto.lat, dto.lng);
    }

    if (dto.sequence !== undefined && dto.sequence !== existing.sequence) {
      await this.reorderOnMove(routeId, existing.sequence, dto.sequence);
    }

    const updated = await this.prisma.stop.update({
      where: { id: stopId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.sequence !== undefined ? { sequence: dto.sequence } : {}),
        ...(dto.lat !== undefined ? { lat: dto.lat } : {}),
        ...(dto.lng !== undefined ? { lng: dto.lng } : {}),
        ...(dto.address !== undefined ? { address: dto.address } : {}),
      },
    });

    await this.invalidateRouteCaches(routeId);
    return updated;
  }

  async delete(routeId: string, stopId: string) {
    const existing = await this.prisma.stop.findFirst({
      where: { id: stopId, routeId },
    });
    if (!existing) {
      throw new HttpException(
        { type: 'STOP_NOT_FOUND', title: 'Parada no encontrada', status: 404, detail: `Stop ${stopId} no encontrado`, instance: `/api/v1/admin/routes/${routeId}/stops/${stopId}` },
        HttpStatus.NOT_FOUND,
      );
    }

    await this.prisma.stop.delete({ where: { id: stopId } });

    // Reorder remaining stops
    await this.prisma.stop.updateMany({
      where: { routeId, sequence: { gt: existing.sequence } },
      data: { sequence: { decrement: 1 } },
    });

    await this.invalidateRouteCaches(routeId);
  }

  /** Stops are embedded in route detail and counted in route lists. */
  private async invalidateRouteCaches(routeId: string): Promise<void> {
    await this.cache.invalidate(`routes:stops:${routeId}`);
    await this.cache.invalidate(`routes:detail:${routeId}`);
    await this.cache.invalidate('routes:list:*');
  }

  private async validateStopProximity(routeId: string, lat: number, lng: number): Promise<void> {
    const result = await this.postgis.validateStopProximity(routeId, lat, lng, MAX_STOP_DISTANCE_METERS);
    if (!result.valid) {
      throw new HttpException(
        {
          type: 'STOP_TOO_FAR_FROM_ROUTE',
          title: 'Parada demasiado lejos de la ruta',
          status: 422,
          detail: `La parada está a ${Math.round(result.distanceMeters)}m de la ruta. Máximo permitido: ${MAX_STOP_DISTANCE_METERS}m.`,
          instance: `/api/v1/admin/routes/${routeId}/stops`,
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }

  private async ensureRouteExists(routeId: string): Promise<void> {
    const route = await this.prisma.route.findUnique({ where: { id: routeId } });
    if (!route) {
      throw new HttpException(
        { type: 'ROUTE_NOT_FOUND', title: 'Ruta no encontrada', status: 404, detail: `Ruta ${routeId} no encontrada`, instance: `/api/v1/admin/routes/${routeId}` },
        HttpStatus.NOT_FOUND,
      );
    }
  }

  private async validateMinStops(_routeId: string): Promise<void> {
    // Soft validation — route can exist in DRAFT with <2 stops
    // Enforced when activating route
  }

  private async reorderOnMove(routeId: string, fromSeq: number, toSeq: number): Promise<void> {
    if (fromSeq < toSeq) {
      await this.prisma.stop.updateMany({
        where: { routeId, sequence: { gt: fromSeq, lte: toSeq } },
        data: { sequence: { decrement: 1 } },
      });
    } else {
      await this.prisma.stop.updateMany({
        where: { routeId, sequence: { gte: toSeq, lt: fromSeq } },
        data: { sequence: { increment: 1 } },
      });
    }
  }
}
