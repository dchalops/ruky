import { Injectable, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PostgisService } from '../../infrastructure/postgis/postgis.service';
import { DayOfWeek } from '@prisma/client';

interface CreateSurgeZoneInput {
  name: string;
  multiplier: number;
  startTime: string;
  endTime: string;
  daysOfWeek: DayOfWeek[];
  geometry: Record<string, unknown>; // GeoJSON Polygon
}

@Injectable()
export class SurgeZonesService {
  private readonly logger = new Logger(SurgeZonesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly postgis: PostgisService,
  ) {}

  async list() {
    return this.prisma.surgeZone.findMany({ orderBy: { name: 'asc' } });
  }

  async getById(id: string) {
    const zone = await this.prisma.surgeZone.findUnique({ where: { id } });
    if (!zone) this.throwNotFound(id);
    return zone;
  }

  async create(input: CreateSurgeZoneInput) {
    const geojson = JSON.stringify(input.geometry);

    // Validate no overlap with existing surge zones in same time range
    const overlaps = await this.postgis.checkSurgeZoneOverlap(
      geojson,
      input.startTime,
      input.endTime,
      input.daysOfWeek,
    );

    if (overlaps) {
      throw new HttpException(
        {
          type: 'SURGE_ZONE_OVERLAP',
          title: 'Zona de surge superpuesta',
          status: 422,
          detail: 'La zona de surge se superpone con otra zona activa en la misma franja horaria.',
          instance: '/api/v1/admin/surge-zones',
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }

    const zone = await this.prisma.surgeZone.create({
      data: {
        name: input.name,
        multiplier: input.multiplier,
        startTime: input.startTime,
        endTime: input.endTime,
        daysOfWeek: input.daysOfWeek,
      },
    });

    await this.postgis.upsertSurgeZoneGeom(zone.id, geojson);

    return zone;
  }

  async update(id: string, input: Partial<CreateSurgeZoneInput>) {
    const existing = await this.prisma.surgeZone.findUnique({ where: { id } });
    if (!existing) this.throwNotFound(id);

    if (input.geometry) {
      const geojson = JSON.stringify(input.geometry);
      const overlaps = await this.postgis.checkSurgeZoneOverlap(
        geojson,
        input.startTime || existing.startTime,
        input.endTime || existing.endTime,
        input.daysOfWeek || existing.daysOfWeek,
        id,
      );

      if (overlaps) {
        throw new HttpException(
          { type: 'SURGE_ZONE_OVERLAP', title: 'Zona superpuesta', status: 422, detail: 'Superposición con zona activa existente.', instance: `/api/v1/admin/surge-zones/${id}` },
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      await this.postgis.upsertSurgeZoneGeom(id, geojson);
    }

    return this.prisma.surgeZone.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.multiplier !== undefined ? { multiplier: input.multiplier } : {}),
        ...(input.startTime !== undefined ? { startTime: input.startTime } : {}),
        ...(input.endTime !== undefined ? { endTime: input.endTime } : {}),
        ...(input.daysOfWeek !== undefined ? { daysOfWeek: input.daysOfWeek } : {}),
      },
    });
  }

  async delete(id: string) {
    const existing = await this.prisma.surgeZone.findUnique({ where: { id } });
    if (!existing) this.throwNotFound(id);
    await this.prisma.surgeZone.delete({ where: { id } });
  }

  private throwNotFound(id: string): never {
    throw new HttpException(
      { type: 'SURGE_ZONE_NOT_FOUND', title: 'Zona no encontrada', status: 404, detail: `Surge zone ${id} no encontrada`, instance: `/api/v1/admin/surge-zones/${id}` },
      HttpStatus.NOT_FOUND,
    );
  }
}
