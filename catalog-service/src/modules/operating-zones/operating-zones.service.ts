import { Injectable, HttpException, HttpStatus } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PostgisService } from '../../infrastructure/postgis/postgis.service';

@Injectable()
export class OperatingZonesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly postgis: PostgisService,
  ) {}

  async listPublic() {
    return this.prisma.operatingZone.findMany({
      where: { active: true },
      orderBy: { name: 'asc' },
    });
  }

  async listAll() {
    return this.prisma.operatingZone.findMany({ orderBy: { name: 'asc' } });
  }

  async getById(id: string) {
    const zone = await this.prisma.operatingZone.findUnique({ where: { id } });
    if (!zone) this.throwNotFound(id);
    return zone;
  }

  async create(data: { name: string; description?: string; geometry: Record<string, unknown> }) {
    const zone = await this.prisma.operatingZone.create({
      data: { name: data.name, description: data.description, active: false },
    });

    await this.postgis.upsertOperatingZoneGeom(zone.id, JSON.stringify(data.geometry));

    return zone;
  }

  async update(id: string, data: { name?: string; description?: string; geometry?: Record<string, unknown> }) {
    const existing = await this.prisma.operatingZone.findUnique({ where: { id } });
    if (!existing) this.throwNotFound(id);

    if (data.geometry) {
      await this.postgis.upsertOperatingZoneGeom(id, JSON.stringify(data.geometry));
    }

    return this.prisma.operatingZone.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.description !== undefined ? { description: data.description } : {}),
      },
    });
  }

  async activate(id: string) {
    const existing = await this.prisma.operatingZone.findUnique({ where: { id } });
    if (!existing) this.throwNotFound(id);

    // Only 1 active zone at a time
    await this.prisma.$transaction([
      this.prisma.operatingZone.updateMany({ where: { active: true }, data: { active: false } }),
      this.prisma.operatingZone.update({ where: { id }, data: { active: true } }),
    ]);

    return this.prisma.operatingZone.findUnique({ where: { id } });
  }

  async delete(id: string) {
    const existing = await this.prisma.operatingZone.findUnique({ where: { id } });
    if (!existing) this.throwNotFound(id);
    await this.prisma.operatingZone.delete({ where: { id } });
  }

  private throwNotFound(id: string): never {
    throw new HttpException(
      { type: 'ZONE_NOT_FOUND', title: 'Zona no encontrada', status: 404, detail: `Zona operativa ${id} no encontrada`, instance: `/api/v1/admin/operating-zones/${id}` },
      HttpStatus.NOT_FOUND,
    );
  }
}
