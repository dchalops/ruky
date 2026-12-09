import { Injectable, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { DayOfWeek, Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { CreateScheduleDto, BulkCreateScheduleDto, CreateScheduleExceptionDto } from './dto/create-schedule.dto';

const DAY_BY_UTC_INDEX: DayOfWeek[] = [
  DayOfWeek.SUNDAY,
  DayOfWeek.MONDAY,
  DayOfWeek.TUESDAY,
  DayOfWeek.WEDNESDAY,
  DayOfWeek.THURSDAY,
  DayOfWeek.FRIDAY,
  DayOfWeek.SATURDAY,
];

/** Current date (YYYY-MM-DD) and time (HH:mm) in Quito (UTC-5, no DST). */
function quitoNow(): { date: string; time: string } {
  const iso = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

@Injectable()
export class SchedulesService {
  private readonly logger = new Logger(SchedulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitmq: RabbitMQService,
  ) {}

  async listByRoute(routeId: string) {
    return this.prisma.schedule.findMany({
      where: { routeId },
      include: { exceptions: true },
      orderBy: [{ dayOfWeek: 'asc' }, { departureTime: 'asc' }],
    });
  }

  /**
   * Passenger-facing schedule list. Without `date`: every active schedule of
   * the route. With `date` (YYYY-MM-DD): only schedules operating that day
   * (matching weekday, active, no exception); for today (Quito time) the
   * already-departed ones are dropped.
   *
   * `availableSeats` is the schedule capacity — seat occupancy lives in
   * booking/matching, not in the catalog.
   */
  async listPublic(routeId: string, date?: string) {
    await this.ensureRouteExists(routeId);

    const where: Prisma.ScheduleWhereInput = { routeId, active: true };
    let targetDate: Date | undefined;
    if (date) {
      targetDate = new Date(`${date}T00:00:00.000Z`);
      if (Number.isNaN(targetDate.getTime())) {
        throw new HttpException(
          { type: 'INVALID_DATE', title: 'Fecha inválida', status: 400, detail: `Fecha ${date} inválida`, instance: `/api/v1/routes/${routeId}/schedules` },
          HttpStatus.BAD_REQUEST,
        );
      }
      where.dayOfWeek = DAY_BY_UTC_INDEX[targetDate.getUTCDay()];
      where.exceptions = { none: { date: targetDate } };
    }

    const schedules = await this.prisma.schedule.findMany({
      where,
      orderBy: [{ dayOfWeek: 'asc' }, { departureTime: 'asc' }],
    });

    const now = quitoNow();
    const filtered =
      date && date === now.date
        ? schedules.filter((s) => s.departureTime > now.time)
        : schedules;

    return {
      data: filtered.map((s) => ({
        id: s.id,
        scheduleId: s.id,
        routeId: s.routeId,
        dayOfWeek: s.dayOfWeek,
        departureTime: s.departureTime,
        arrivalTime: s.arrivalTime,
        capacity: s.capacity,
        availableSeats: s.capacity,
        active: s.active,
        ...(date ? { date } : {}),
      })),
    };
  }

  /** Single schedule lookup used by matching-service and pricing-service. */
  async getPublicById(scheduleId: string) {
    const s = await this.prisma.schedule.findUnique({ where: { id: scheduleId } });
    if (!s) this.throwNotFound(scheduleId);
    return {
      id: s!.id,
      routeId: s!.routeId,
      dayOfWeek: s!.dayOfWeek,
      departureTime: s!.departureTime,
      arrivalTime: s!.arrivalTime,
      capacity: s!.capacity,
      active: s!.active,
    };
  }

  async create(routeId: string, dto: CreateScheduleDto) {
    await this.ensureRouteExists(routeId);

    return this.prisma.schedule.create({
      data: {
        routeId,
        dayOfWeek: dto.dayOfWeek,
        departureTime: dto.departureTime,
        arrivalTime: dto.arrivalTime || dto.departureTime,
        capacity: dto.capacity || 4,
      },
    });
  }

  async bulkCreate(routeId: string, dto: BulkCreateScheduleDto) {
    await this.ensureRouteExists(routeId);

    const created = await this.prisma.$transaction(
      dto.schedules.map((s) =>
        this.prisma.schedule.create({
          data: {
            routeId,
            dayOfWeek: s.dayOfWeek,
            departureTime: s.departureTime,
            arrivalTime: s.arrivalTime || s.departureTime,
            capacity: s.capacity || 4,
          },
        }),
      ),
    );

    return created;
  }

  async update(scheduleId: string, dto: Partial<CreateScheduleDto>) {
    const existing = await this.prisma.schedule.findUnique({ where: { id: scheduleId } });
    if (!existing) this.throwNotFound(scheduleId);

    return this.prisma.schedule.update({
      where: { id: scheduleId },
      data: {
        ...(dto.dayOfWeek !== undefined ? { dayOfWeek: dto.dayOfWeek } : {}),
        ...(dto.departureTime !== undefined ? { departureTime: dto.departureTime } : {}),
        ...(dto.arrivalTime !== undefined ? { arrivalTime: dto.arrivalTime } : {}),
        ...(dto.capacity !== undefined ? { capacity: dto.capacity } : {}),
      },
    });
  }

  async delete(scheduleId: string) {
    const existing = await this.prisma.schedule.findUnique({ where: { id: scheduleId } });
    if (!existing) this.throwNotFound(scheduleId);

    await this.prisma.schedule.delete({ where: { id: scheduleId } });
  }

  async addException(scheduleId: string, dto: CreateScheduleExceptionDto) {
    const existing = await this.prisma.schedule.findUnique({ where: { id: scheduleId } });
    if (!existing) this.throwNotFound(scheduleId);

    const exception = await this.prisma.scheduleException.create({
      data: {
        scheduleId,
        date: new Date(dto.date),
        reason: dto.reason,
      },
    });

    await this.rabbitmq.publish('schedule.cancelled', {
      scheduleId,
      routeId: existing.routeId,
      date: dto.date,
      reason: dto.reason,
    });

    return exception;
  }

  async getAvailability(routeId: string, date: string, time?: string) {
    const targetDate = new Date(date);
    const dayNames: Record<number, string> = {
      0: 'SUNDAY', 1: 'MONDAY', 2: 'TUESDAY', 3: 'WEDNESDAY',
      4: 'THURSDAY', 5: 'FRIDAY', 6: 'SATURDAY',
    };
    const dayOfWeek = dayNames[targetDate.getDay()];

    const schedules = await this.prisma.schedule.findMany({
      where: {
        routeId,
        dayOfWeek: dayOfWeek as never,
        active: true,
        exceptions: { none: { date: targetDate } },
      },
      orderBy: { departureTime: 'asc' },
    });

    let filtered = schedules;
    if (time) {
      filtered = schedules.filter((s) => s.departureTime >= time);
    }

    return filtered.map((s) => ({
      scheduleId: s.id,
      departureTime: s.departureTime,
      arrivalTime: s.arrivalTime,
      capacity: s.capacity,
      dayOfWeek: s.dayOfWeek,
    }));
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

  private throwNotFound(id: string): never {
    throw new HttpException(
      { type: 'SCHEDULE_NOT_FOUND', title: 'Horario no encontrado', status: 404, detail: `Horario ${id} no encontrado`, instance: `/api/v1/admin/schedules/${id}` },
      HttpStatus.NOT_FOUND,
    );
  }
}
