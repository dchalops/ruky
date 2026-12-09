import { BadRequestException, Body, Controller, Get, Module, Post, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ServiceProxy } from '../../common/proxy/service-proxy';

export const AUDIENCES = ['USER', 'ROUTE', 'ALL_PASSENGERS', 'ALL_DRIVERS', 'ALL'] as const;
type Audience = (typeof AUDIENCES)[number];

export class SendAnnouncementDto {
  @IsIn(AUDIENCES as unknown as string[])
  audience!: Audience;

  /** USER */
  @IsOptional()
  @IsUUID()
  userId?: string;

  /** ROUTE: route + service date (+ optional schedule) */
  @IsOptional()
  @IsUUID()
  routeId?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date debe tener formato YYYY-MM-DD' })
  date?: string;

  @IsOptional()
  @IsUUID()
  scheduleId?: string;

  /** Description for the history ("Ruta MM-01 · 2026-12-03 07:00", "Ana Pérez"). */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  audienceLabel?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  message!: string;
}

interface UsersPage {
  data: Array<{ id: string; status?: string }>;
  totalPages?: number;
}

const ROLE_BY_AUDIENCE: Partial<Record<Audience, string[]>> = {
  ALL_PASSENGERS: ['CLIENT'],
  ALL_DRIVERS: ['DRIVER'],
  ALL: ['CLIENT', 'DRIVER'],
};

/**
 * Panel → Avisos: an announcement for one user, the passengers of a route
 * (date and optional schedule), all passengers, all drivers or everyone.
 * admin-bff resolves the recipients (auth-service users, booking-service
 * route passengers) and notification-service sends push + in-app inbox.
 */
@Controller('api/v1/admin/announcements')
@Roles('ADMIN', 'SUPER_ADMIN')
export class AnnouncementsController {
  private readonly auth: ServiceProxy;
  private readonly booking: ServiceProxy;
  private readonly notification: ServiceProxy;

  constructor(config: ConfigService) {
    this.auth = new ServiceProxy('auth', config.getOrThrow<string>('AUTH_SERVICE_URL'));
    this.booking = new ServiceProxy('booking', config.getOrThrow<string>('BOOKING_SERVICE_URL'));
    this.notification = new ServiceProxy(
      'notification',
      config.get<string>('NOTIFICATION_SERVICE_URL') ?? 'http://notification-service:3011',
    );
  }

  @Get()
  history(@Req() req: any) {
    return this.notification.forward({
      method: 'GET',
      path: '/api/v1/notifications/admin/broadcasts',
      authorization: req.headers.authorization,
    });
  }

  @Post()
  async send(@Body() dto: SendAnnouncementDto, @Req() req: any) {
    const authorization: string | undefined = req.headers.authorization;
    const userIds = await this.recipients(dto, authorization);
    if (!userIds.length) {
      throw new BadRequestException({
        type: 'NO_RECIPIENTS',
        title: 'Sin destinatarios',
        status: 400,
        detail: 'No hay usuarios que reciban este aviso con los filtros elegidos.',
      });
    }
    return this.notification.forward({
      method: 'POST',
      path: '/api/v1/notifications/admin/broadcasts',
      body: {
        title: dto.title,
        message: dto.message,
        audience: dto.audience,
        audienceLabel: dto.audienceLabel,
        userIds,
      },
      authorization,
    });
  }

  private async recipients(dto: SendAnnouncementDto, authorization?: string): Promise<string[]> {
    if (dto.audience === 'USER') {
      if (!dto.userId) throw new BadRequestException('Elige el usuario que recibirá el aviso');
      return [dto.userId];
    }
    if (dto.audience === 'ROUTE') {
      if (!dto.routeId || !dto.date) throw new BadRequestException('Elige la ruta y la fecha');
      const res = await this.booking.forward<{ userIds: string[] }>({
        method: 'GET',
        path: '/api/v1/bookings/route-passengers',
        query: { routeId: dto.routeId, date: dto.date, scheduleId: dto.scheduleId },
        authorization,
      });
      return res.userIds ?? [];
    }
    const ids = new Set<string>();
    for (const role of ROLE_BY_AUDIENCE[dto.audience] ?? []) {
      for (let page = 1; page <= 500; page++) {
        const res = await this.auth.forward<UsersPage>({
          method: 'GET',
          path: '/api/v1/admin/users',
          query: { role, status: 'ACTIVE', page, limit: 100 },
          authorization,
        });
        for (const u of res.data ?? []) ids.add(u.id);
        if (!res.data?.length || page >= (res.totalPages ?? 1)) break;
      }
    }
    return [...ids];
  }
}

@Module({ controllers: [AnnouncementsController] })
export class AnnouncementsModule {}
