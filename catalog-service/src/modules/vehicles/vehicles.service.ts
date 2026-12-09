import { Injectable, HttpException, HttpStatus } from '@nestjs/common';
import { Vehicle, VehicleStatus } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { CreateVehicleDto } from './dto/create-vehicle.dto';

@Injectable()
export class VehiclesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: { page?: number; perPage?: number; status?: string; driverId?: string }) {
    const page = params.page || 1;
    const perPage = params.perPage || 20;
    const where: Record<string, unknown> = {};
    if (params.status) where['status'] = params.status;
    if (params.driverId) where['driverId'] = params.driverId;

    const [data, total] = await this.prisma.$transaction([
      this.prisma.vehicle.findMany({
        where,
        skip: (page - 1) * perPage,
        take: perPage,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.vehicle.count({ where }),
    ]);

    return { data, meta: { total, page, perPage, totalPages: Math.ceil(total / perPage) } };
  }

  /**
   * Vehicle assigned to a driver: an ACTIVE one if any, otherwise the most
   * recently updated (e.g. in MAINTENANCE). 404 when the driver has none.
   */
  /**
   * Driver app "Registrar mi vehículo": the vehicle is created for the driver
   * as PENDING_REVIEW (cannot work with it) until the panel activates it.
   */
  async registerOwn(driverId: string, dto: CreateVehicleDto) {
    const existing = await this.prisma.vehicle.findFirst({
      where: { driverId, status: { not: VehicleStatus.RETIRED } },
    });
    if (existing) {
      throw new HttpException(
        {
          type: 'VEHICLE_ALREADY_REGISTERED',
          title: 'Ya tienes un vehículo',
          status: 409,
          detail: `Ya tienes el vehículo ${existing.plate}. Para cambiarlo comunícate con Ruky.`,
          instance: '/api/v1/vehicles/me',
        },
        HttpStatus.CONFLICT,
      );
    }
    const created = await this.create({ ...dto, plate: dto.plate.trim().toUpperCase(), driverId, categoryId: undefined });
    const pending = await this.prisma.vehicle.update({
      where: { id: created.id },
      data: { status: VehicleStatus.PENDING_REVIEW },
    });
    return toDriverVehicleResponse(pending);
  }

  async getByDriver(driverId: string) {
    const vehicles = await this.prisma.vehicle.findMany({
      where: { driverId, status: { not: VehicleStatus.RETIRED } },
      orderBy: { updatedAt: 'desc' },
    });
    const vehicle = vehicles.find((v) => v.status === VehicleStatus.ACTIVE) ?? vehicles[0];
    if (!vehicle) {
      throw new HttpException(
        { type: 'VEHICLE_NOT_FOUND', title: 'Vehículo no encontrado', status: 404, detail: `El conductor ${driverId} no tiene vehículo asignado`, instance: '/api/v1/vehicles' },
        HttpStatus.NOT_FOUND,
      );
    }
    return toDriverVehicleResponse(vehicle);
  }

  async getById(id: string) {
    const vehicle = await this.prisma.vehicle.findUnique({ where: { id } });
    if (!vehicle) this.throwNotFound(id);
    return vehicle;
  }

  async create(dto: CreateVehicleDto) {
    const existing = await this.prisma.vehicle.findUnique({ where: { plate: dto.plate } });
    if (existing) {
      throw new HttpException(
        { type: 'PLATE_ALREADY_EXISTS', title: 'Placa duplicada', status: 409, detail: `La placa ${dto.plate} ya está registrada`, instance: '/api/v1/admin/vehicles' },
        HttpStatus.CONFLICT,
      );
    }

    return this.prisma.vehicle.create({
      data: {
        plate: dto.plate,
        brand: dto.brand,
        model: dto.model,
        year: dto.year,
        color: dto.color,
        capacity: dto.capacity || 4,
        categoryId: dto.categoryId,
        driverId: dto.driverId,
        photoUrl: dto.photoUrl,
        soatExpiresAt: dto.soatExpiresAt ? new Date(dto.soatExpiresAt) : undefined,
        rtmExpiresAt: dto.rtmExpiresAt ? new Date(dto.rtmExpiresAt) : undefined,
      },
    });
  }

  async update(id: string, dto: Partial<CreateVehicleDto> & { status?: VehicleStatus }) {
    const existing = await this.prisma.vehicle.findUnique({ where: { id } });
    if (!existing) this.throwNotFound(id);

    return this.prisma.vehicle.update({
      where: { id },
      data: {
        ...(dto.brand !== undefined ? { brand: dto.brand } : {}),
        ...(dto.model !== undefined ? { model: dto.model } : {}),
        ...(dto.year !== undefined ? { year: dto.year } : {}),
        ...(dto.color !== undefined ? { color: dto.color } : {}),
        ...(dto.capacity !== undefined ? { capacity: dto.capacity } : {}),
        ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
        ...(dto.driverId !== undefined ? { driverId: dto.driverId } : {}),
        ...(dto.photoUrl !== undefined ? { photoUrl: dto.photoUrl } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.soatExpiresAt !== undefined ? { soatExpiresAt: new Date(dto.soatExpiresAt) } : {}),
        ...(dto.rtmExpiresAt !== undefined ? { rtmExpiresAt: new Date(dto.rtmExpiresAt) } : {}),
      },
    });
  }

  async delete(id: string) {
    const existing = await this.prisma.vehicle.findUnique({ where: { id } });
    if (!existing) this.throwNotFound(id);
    await this.prisma.vehicle.delete({ where: { id } });
  }

  private throwNotFound(id: string): never {
    throw new HttpException(
      { type: 'VEHICLE_NOT_FOUND', title: 'Vehículo no encontrado', status: 404, detail: `Vehículo ${id} no encontrado`, instance: `/api/v1/admin/vehicles/${id}` },
      HttpStatus.NOT_FOUND,
    );
  }
}

/** Read shape for drivers / services (field names aligned with matching's vehicle contract). */
export function toDriverVehicleResponse(v: Vehicle) {
  return {
    id: v.id,
    vehicleId: v.id,
    driverId: v.driverId,
    plate: v.plate,
    brand: v.brand,
    model: v.model,
    year: v.year,
    color: v.color,
    capacity: v.capacity,
    categoryId: v.categoryId,
    status: v.status,
    photoUrl: v.photoUrl,
    soatExpiresAt: v.soatExpiresAt ? v.soatExpiresAt.toISOString().slice(0, 10) : null,
    rtmExpiresAt: v.rtmExpiresAt ? v.rtmExpiresAt.toISOString().slice(0, 10) : null,
  };
}
