import {
  BadRequestException,
  Controller,
  Get,
  Injectable,
  Logger,
  Module,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { VehicleStatus } from '@prisma/client';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  DEFAULT_DIGITS,
  DEFAULT_HOURS,
  PicoPlacaConfig,
  RestrictedSpan,
  conflictMessage,
  firstConflict,
  lastDigit,
  localDay,
  parseDigits,
  parseHours,
  spansForDay,
} from './pico-placa.policy';

const CACHE_MS = 60_000;

/**
 * Pico y placa (Quito) for Ruky's drivers: their app shows today's
 * restriction, and user-service (going online / sweep), booking-service
 * (taking a route) and dispatch-service (scheduled rides) refuse work in the
 * restricted hours. Rules are catalog system parameters (panel → Configuración).
 */
@Injectable()
export class PicoPlacaService {
  private readonly logger = new Logger(PicoPlacaService.name);
  private cfgCache: { cfg: PicoPlacaConfig; at: number } | null = null;
  private holidayCache: { exact: Set<string>; recurring: Set<string>; at: number } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async config(): Promise<PicoPlacaConfig> {
    if (this.cfgCache && Date.now() - this.cfgCache.at < CACHE_MS) return this.cfgCache.cfg;
    const rows = await this.prisma.systemParameter.findMany({
      where: { key: { in: ['PICO_PLACA_ENABLED', 'PICO_PLACA_HOURS', 'PICO_PLACA_DIGITS'] } },
    });
    const value = (k: string) => rows.find((r) => r.key === k)?.value;
    let windows: PicoPlacaConfig['windows'];
    let digits: PicoPlacaConfig['digits'];
    try {
      windows = parseHours(value('PICO_PLACA_HOURS') ?? DEFAULT_HOURS);
      digits = parseDigits(value('PICO_PLACA_DIGITS') ?? DEFAULT_DIGITS);
    } catch (e) {
      this.logger.error(`Invalid pico y placa parameters, using defaults: ${(e as Error).message}`);
      windows = parseHours(DEFAULT_HOURS);
      digits = parseDigits(DEFAULT_DIGITS);
    }
    const cfg: PicoPlacaConfig = {
      enabled: (value('PICO_PLACA_ENABLED') ?? 'true').trim().toLowerCase() !== 'false',
      windows,
      digits,
    };
    this.cfgCache = { cfg, at: Date.now() };
    return cfg;
  }

  /** Holiday lookup (exact dates + recurring month-day), cached 1 min. */
  async holidays(): Promise<(date: string) => boolean> {
    if (!this.holidayCache || Date.now() - this.holidayCache.at > CACHE_MS) {
      const rows = await this.prisma.holiday.findMany({ select: { date: true, recurring: true } });
      const exact = new Set<string>();
      const recurring = new Set<string>();
      for (const r of rows) {
        const d = r.date.toISOString().slice(0, 10);
        (r.recurring ? recurring : exact).add(r.recurring ? d.slice(5) : d);
      }
      this.holidayCache = { exact, recurring, at: Date.now() };
    }
    const { exact, recurring } = this.holidayCache;
    return (date: string) => exact.has(date) || recurring.has(date.slice(5));
  }

  async plateOfDriver(driverId: string): Promise<string | null> {
    const vehicles = await this.prisma.vehicle.findMany({
      where: { driverId, status: { not: VehicleStatus.RETIRED } },
      orderBy: { updatedAt: 'desc' },
      select: { plate: true, status: true },
    });
    const v = vehicles.find((x) => x.status === VehicleStatus.ACTIVE) ?? vehicles[0];
    return v?.plate ?? null;
  }

  /** Today's situation for the driver app banner. */
  async today(plate: string | null, now = new Date()) {
    const cfg = await this.config();
    const isHoliday = await this.holidays();
    const { date } = localDay(now);
    const spans = plate ? spansForDay(cfg, plate, now, isHoliday) : [];
    const t = now.getTime();
    const active = spans.find((s) => t >= Date.parse(s.start) && t < Date.parse(s.end)) ?? null;
    const next = spans.find((s) => Date.parse(s.start) > t) ?? null;
    const hours = spans.map((s) => `${s.startLocal} a ${s.endLocal}`).join(' y ');
    let message: string | null = null;
    if (spans.length && plate) {
      message = active
        ? `Tienes pico y placa ahora (placa ${plate}, termina en ${lastDigit(plate)}) hasta las ${active.endLocal}. No puedes conectarte ni tomar viajes en este horario.`
        : `Hoy tienes pico y placa (placa ${plate}, termina en ${lastDigit(plate)}): ${hours}. En ese horario no podrás conectarte ni tomar viajes.`;
    }
    return {
      enabled: cfg.enabled,
      date,
      holiday: isHoliday(date),
      plate,
      lastDigit: plate ? lastDigit(plate) : null,
      restrictedToday: spans.length > 0,
      windows: spans,
      activeNow: active,
      next,
      message,
    };
  }

  /** Is the plate restricted at any moment of [from, to]? */
  async check(plate: string | null, from: Date, to: Date) {
    if (!plate) return { restricted: false, plate: null, conflict: null as RestrictedSpan | null, message: null as string | null };
    const conflict = firstConflict(await this.config(), plate, from, to, await this.holidays());
    return {
      restricted: !!conflict,
      plate,
      conflict,
      message: conflict ? conflictMessage(plate, conflict, from) : null,
    };
  }
}

const parseInstant = (v: string | undefined, name: string): Date | null => {
  if (!v) return null;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new BadRequestException(`${name} debe ser una fecha ISO 8601`);
  return d;
};

/** Driver app: today's pico y placa for the driver's vehicle. */
@ApiTags('Vehicles')
@ApiBearerAuth()
@Controller('api/v1/vehicles')
export class PicoPlacaDriverController {
  constructor(private readonly svc: PicoPlacaService) {}

  @Get('me/pico-placa')
  @Roles('DRIVER')
  @ApiOperation({ summary: 'Pico y placa de hoy para el vehículo del conductor (alerta en la app)' })
  async me(@CurrentUser() user: JwtPayload) {
    return this.svc.today(await this.svc.plateOfDriver(user.sub));
  }
}

/**
 * Services (no token, internal network; Kong does not route /internal):
 * GET /api/v1/internal/pico-placa/check?driverId|plate&from&to
 */
@ApiTags('Internal')
@Public()
@Controller('api/v1/internal/pico-placa')
export class PicoPlacaInternalController {
  constructor(private readonly svc: PicoPlacaService) {}

  @Get('check')
  @ApiOperation({ summary: '¿El vehículo (por conductor o placa) tiene pico y placa en [from, to]?' })
  async check(
    @Query('driverId') driverId?: string,
    @Query('plate') plate?: string,
    @Query('from') fromRaw?: string,
    @Query('to') toRaw?: string,
  ) {
    if (!driverId && !plate) throw new BadRequestException('Indica driverId o plate');
    if (driverId && !/^[0-9a-f-]{36}$/i.test(driverId)) throw new BadRequestException('driverId inválido');
    const from = parseInstant(fromRaw, 'from') ?? new Date();
    const to = parseInstant(toRaw, 'to') ?? from;
    const p = plate?.trim() || (driverId ? await this.svc.plateOfDriver(driverId) : null);
    return this.svc.check(p, from, to);
  }
}

@Module({
  controllers: [PicoPlacaDriverController, PicoPlacaInternalController],
  providers: [PicoPlacaService, PrismaService],
  exports: [PicoPlacaService],
})
export class PicoPlacaModule {}
