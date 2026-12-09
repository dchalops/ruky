import { Injectable, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { DayOfWeek, PricingMode, PricingRule, PricingRuleStatus, Prisma, RouteStatus } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PostgisService } from '../../infrastructure/postgis/postgis.service';
import { AvailableVehicleQueryDto } from './dto/internal.dto';
import { toDriverVehicleResponse } from '../vehicles/vehicles.service';

/** Quito has a fixed UTC-5 offset (no DST). */
const SERVICE_UTC_OFFSET_MS = -5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const DAY_BY_UTC_INDEX: DayOfWeek[] = [
  DayOfWeek.SUNDAY,
  DayOfWeek.MONDAY,
  DayOfWeek.TUESDAY,
  DayOfWeek.WEDNESDAY,
  DayOfWeek.THURSDAY,
  DayOfWeek.FRIDAY,
  DayOfWeek.SATURDAY,
];

/** Used when a SHARED rule has `peakHours = NULL` (docs/06-algoritmos/04-pricing.md §6, paso 5). */
export const DEFAULT_PEAK_HOURS = [
  { start: '07:00', end: '09:00', multiplier: 1.25 },
  { start: '17:00', end: '19:00', multiplier: 1.25 },
];

/**
 * Used when a SHARED rule has `occupancyMultipliers = NULL`: multiplier by
 * expected passengers ("4" = 4 or more), docs/06-algoritmos/04-pricing.md §6, paso 4.
 */
export const DEFAULT_OCCUPANCY_MULTIPLIERS: Record<'1' | '2' | '3' | '4', number> = {
  '1': 2.0,
  '2': 1.5,
  '3': 1.2,
  '4': 1.0,
};

export interface AirportZone {
  name: string;
  lat: number;
  lng: number;
  radiusKm: number;
}

/** Used when system parameter AIRPORT_ZONES is unset or invalid. */
export const DEFAULT_AIRPORT_ZONES: AirportZone[] = [
  { name: 'Aeropuerto Internacional Mariscal Sucre (UIO)', lat: -0.1292, lng: -78.3575, radiusKm: 2.5 },
];

/** Parses AIRPORT_ZONES (JSON array); invalid entries are skipped, unparseable → defaults. */
export function parseAirportZones(raw: string | null): AirportZone[] {
  if (raw === null) return DEFAULT_AIRPORT_ZONES;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_AIRPORT_ZONES;
    return parsed
      .map((a) => ({
        name: String(a?.name ?? 'Aeropuerto'),
        lat: Number(a?.lat),
        lng: Number(a?.lng),
        radiusKm: Number(a?.radiusKm),
      }))
      .filter((a) => Number.isFinite(a.lat) && Number.isFinite(a.lng) && Number.isFinite(a.radiusKm) && a.radiusKm > 0);
  } catch {
    return DEFAULT_AIRPORT_ZONES;
  }
}

/** Rule occupancy multipliers merged over the defaults, as decimal strings. */
export function occupancyMultipliersOf(raw: unknown): Record<'1' | '2' | '3' | '4', string> {
  const stored = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = {} as Record<'1' | '2' | '3' | '4', string>;
  for (const k of ['1', '2', '3', '4'] as const) {
    const v = Number(stored[k]);
    out[k] = String(Number.isFinite(v) && v > 0 ? v : DEFAULT_OCCUPANCY_MULTIPLIERS[k]);
  }
  return out;
}

const PLATFORM_FEE_PARAM = 'platform_fee_percentage'; // percentage, e.g. "15"
const AIRPORT_ZONES_PARAM = 'AIRPORT_ZONES'; // JSON [{name, lat, lng, radiusKm}]
const SURGE_CAP_PARAM = 'SURGE_MAX_MULTIPLIER'; // e.g. "3.0"
const DEFAULT_SURGE_CAP = '3.00';

type RuleScope = 'ROUTE' | 'CATEGORY' | 'GLOBAL';

export interface GeoJsonPolygon {
  type: string;
  coordinates: number[][][];
}

/** Start/end (UTC instants) of a service-local calendar day. */
export function serviceDayBounds(date: string): { start: Date; end: Date } {
  const start = new Date(new Date(`${date}T00:00:00.000Z`).getTime() - SERVICE_UTC_OFFSET_MS);
  if (Number.isNaN(start.getTime())) {
    throw new HttpException(
      { type: 'INVALID_DATE', title: 'Fecha inválida', status: 400, detail: `Fecha ${date} inválida`, instance: '/api/v1/internal' },
      HttpStatus.BAD_REQUEST,
    );
  }
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

function dayOfWeekOf(date: string): DayOfWeek {
  return DAY_BY_UTC_INDEX[new Date(`${date}T00:00:00.000Z`).getUTCDay()];
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((v) => parseInt(v, 10));
  return h * 60 + m;
}

/**
 * Whether a surge window (`HH:mm`–`HH:mm`, service-local, may cross midnight)
 * is active at `at`, and when it ends. `daysOfWeek` refers to the day the
 * window starts.
 */
export function surgeWindowAt(
  at: Date,
  startTime: string,
  endTime: string,
  daysOfWeek: string[],
): { active: boolean; expiresAt?: Date } {
  const local = new Date(at.getTime() + SERVICE_UTC_OFFSET_MS);
  const localMidnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const start = toMinutes(startTime);
  const end = toMinutes(endTime);
  const today = DAY_BY_UTC_INDEX[local.getUTCDay()];
  const yesterday = DAY_BY_UTC_INDEX[(local.getUTCDay() + 6) % 7];
  // local wall-clock minute-of-day → UTC instant
  const instant = (dayOffset: number, minuteOfDay: number) =>
    new Date(localMidnight + dayOffset * DAY_MS + minuteOfDay * 60_000 - SERVICE_UTC_OFFSET_MS);

  if (start < end) {
    if (daysOfWeek.includes(today) && minute >= start && minute < end) {
      return { active: true, expiresAt: instant(0, end) };
    }
    return { active: false };
  }
  // Overnight window (e.g. 22:00–02:00)
  if (daysOfWeek.includes(today) && minute >= start) {
    return { active: true, expiresAt: instant(1, end) };
  }
  if (daysOfWeek.includes(yesterday) && minute < end) {
    return { active: true, expiresAt: instant(0, end) };
  }
  return { active: false };
}

/**
 * Read-only lookups consumed service-to-service by pricing-service and
 * matching-service. Catalog stays the source of truth for pricing rules,
 * holidays, zones and vehicles; these methods only shape that data for the
 * Go clients.
 */
@Injectable()
export class InternalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly postgis: PostgisService,
  ) {}

  // ── Shared-route pricing rule ──────────────────────────────

  /**
   * Most specific ACTIVE SHARED rule valid on `date`:
   * route-specific → route category → global (routeId & categoryId NULL).
   */
  async getSharedPricingRule(routeId: string, date: string) {
    const route = await this.prisma.route.findUnique({
      where: { id: routeId },
      select: { id: true, status: true, categoryId: true, pricePerSeat: true },
    });
    if (!route) this.notFound('ROUTE_NOT_FOUND', `Ruta ${routeId} no encontrada`);
    if (route!.status !== RouteStatus.ACTIVE) {
      this.notFound('ROUTE_NOT_AVAILABLE', `Ruta ${routeId} no está activa`);
    }

    const scopes: Prisma.PricingRuleWhereInput[] = [
      { routeId },
      { routeId: null, categoryId: null },
    ];
    if (route!.categoryId) scopes.push({ routeId: null, categoryId: route!.categoryId });

    const candidates = await this.prisma.pricingRule.findMany({
      where: { mode: PricingMode.SHARED, AND: [this.validOn(date), { OR: scopes }] },
      orderBy: { validFrom: 'desc' },
    });

    const scopeOf = (r: PricingRule): RuleScope =>
      r.routeId ? 'ROUTE' : r.categoryId ? 'CATEGORY' : 'GLOBAL';
    const rank: Record<RuleScope, number> = { ROUTE: 0, CATEGORY: 1, GLOBAL: 2 };
    const rule = candidates.sort((a, b) => rank[scopeOf(a)] - rank[scopeOf(b)])[0];
    if (!rule) {
      this.notFound('NO_PRICING_RULE', `No existe regla de tarifa activa para la ruta ${routeId} en ${date}`);
    }

    const platformPct = rule.platformPct ?? (await this.platformPctFromParams());

    return {
      id: rule.id,
      ruleKey: rule.ruleKey,
      version: rule.version,
      scope: scopeOf(rule),
      routeId,
      currency: rule.currency,
      baseFare: rule.baseFare.toString(),
      perKm: rule.perKmRate.toString(),
      perStop: rule.perStopFee.toString(),
      minFare: rule.minimumFare.toString(),
      holidayMultiplier: rule.holidayMultiplier.toString(),
      peakHours: this.peakHoursOf(rule),
      occupancyMultipliers: occupancyMultipliersOf(rule.occupancyMultipliers),
      platformPct: platformPct !== null ? platformPct.toString() : null,
      validFrom: rule.validFrom.toISOString(),
      validTo: rule.validTo ? rule.validTo.toISOString() : null,
      // The route's own per-seat price (what the passenger app shows). When
      // set, pricing-service charges exactly this per seat instead of the
      // distance formula of the rule.
      fixedFarePerSeat:
        route!.pricePerSeat && route!.pricePerSeat.gt(0) ? route!.pricePerSeat.toString() : null,
    };
  }

  // ── Private-ride pricing rule ──────────────────────────────

  /** Most specific ACTIVE PRIVATE rule: category → global. */
  async getPrivatePricingRule(categoryId: string, date: string) {
    const category = await this.prisma.serviceCategory.findUnique({
      where: { id: categoryId },
      select: { id: true, active: true },
    });
    if (!category || !category.active) {
      this.notFound('CATEGORY_NOT_FOUND', `Categoría ${categoryId} no existe o no está activa`);
    }

    const candidates = await this.prisma.pricingRule.findMany({
      where: {
        mode: PricingMode.PRIVATE,
        AND: [this.validOn(date), { OR: [{ categoryId }, { categoryId: null }] }],
      },
      orderBy: { validFrom: 'desc' },
    });
    const rule = candidates.sort((a, b) => Number(!a.categoryId) - Number(!b.categoryId))[0];
    if (!rule) {
      this.notFound('NO_PRICING_RULE', `No existe regla de tarifa privada activa para la categoría ${categoryId}`);
    }

    const platformPct = rule.platformPct ?? (await this.platformPctFromParams());
    const surgeCap = await this.getParam(SURGE_CAP_PARAM);
    const airportZones = parseAirportZones(await this.getParam(AIRPORT_ZONES_PARAM));

    return {
      id: rule.id,
      ruleKey: rule.ruleKey,
      version: rule.version,
      categoryId: rule.categoryId,
      currency: rule.currency,
      baseFare: rule.baseFare.toString(),
      perKm: rule.perKmRate.toString(),
      perMin: rule.perMinuteRate.toString(),
      minFare: rule.minimumFare.toString(),
      categoryMultiplier: rule.categoryMultiplier.toString(),
      // Fraction of the fare charged 22:00–06:00 (America/Guayaquil).
      nightSurchargePct: rule.nightSurchargePct.toString(),
      airportFee: rule.airportFee.toString(),
      airportZones,
      surgeCap: surgeCap && !Number.isNaN(Number(surgeCap)) ? String(Number(surgeCap)) : DEFAULT_SURGE_CAP,
      platformPct: platformPct !== null ? platformPct.toString() : null,
      validFrom: rule.validFrom.toISOString(),
      validTo: rule.validTo ? rule.validTo.toISOString() : null,
    };
  }

  // ── Holidays ───────────────────────────────────────────────

  /** Exact-date holiday, or a recurring one on the same month/day. Only EC is modelled. */
  async checkHoliday(date: string, country = 'EC') {
    const iso = country.toUpperCase();
    serviceDayBounds(date); // validates the date
    if (iso !== 'EC') return { date, country: iso, isHoliday: false, holiday: null };

    const rows = await this.prisma.$queryRaw<Array<{ id: string; name: string }>>`
      SELECT id::text AS id, name
      FROM holidays
      WHERE date = ${date}::date
         OR (recurring AND EXTRACT(MONTH FROM date) = EXTRACT(MONTH FROM ${date}::date)
                       AND EXTRACT(DAY FROM date) = EXTRACT(DAY FROM ${date}::date))
      ORDER BY (date = ${date}::date) DESC
      LIMIT 1`;

    const holiday = rows[0] ?? null;
    return { date, country: iso, isHoliday: holiday !== null, holiday };
  }

  // ── Zones ──────────────────────────────────────────────────

  /** Active operating zones with their GeoJSON polygon. */
  async listOperatingZones() {
    const result = await this.postgis.query<{
      id: string;
      name: string;
      description: string | null;
      active: boolean;
      geometry: GeoJsonPolygon;
    }>(
      `SELECT id::text AS id, name, description, active,
              ST_AsGeoJSON(geom::geometry)::json AS geometry
       FROM operating_zones
       WHERE active = true AND geom IS NOT NULL
       ORDER BY name`,
    );
    return result.rows;
  }

  /**
   * Surge zones in effect at `at` (default now): active flag, day of week and
   * time window evaluated in service-local time. `expiresAt` is when the
   * current window ends.
   */
  async listActiveSurgeZones(at?: string) {
    const when = at ? new Date(at) : new Date();
    if (Number.isNaN(when.getTime())) {
      throw new HttpException(
        { type: 'INVALID_DATE', title: 'Fecha inválida', status: 400, detail: `Instante ${at} inválido`, instance: '/api/v1/internal/zones/surge' },
        HttpStatus.BAD_REQUEST,
      );
    }

    const result = await this.postgis.query<{
      id: string;
      name: string;
      multiplier: string;
      start_time: string;
      end_time: string;
      days_of_week: string[];
      geometry: GeoJsonPolygon;
    }>(
      `SELECT id::text AS id, name, multiplier::text AS multiplier, start_time, end_time,
              days_of_week::text[] AS days_of_week,
              ST_AsGeoJSON(geom::geometry)::json AS geometry
       FROM surge_zones
       WHERE active = true AND geom IS NOT NULL
       ORDER BY name`,
    );

    return result.rows.flatMap((z) => {
      const w = surgeWindowAt(when, z.start_time, z.end_time, z.days_of_week);
      if (!w.active) return [];
      return [{
        id: z.id,
        name: z.name,
        multiplier: z.multiplier,
        startTime: z.start_time,
        endTime: z.end_time,
        daysOfWeek: z.days_of_week,
        expiresAt: w.expiresAt!.toISOString(),
        geometry: z.geometry,
      }];
    });
  }

  // ── Vehicles ───────────────────────────────────────────────

  /**
   * First eligible vehicle (with an assigned driver) for a route schedule on a
   * date. Eligibility: route ACTIVE; schedule of that route, active and
   * operating that weekday without exception; vehicle ACTIVE, driver
   * assigned, SOAT/RTM not expired, capacity ≥ seats, category equal to the
   * route's (or uncategorised), not excluded by the caller. Ordering: exact
   * category first, then larger capacity, then plate.
   *
   * Driver KYC / suspension / online status live in auth/user services and
   * are not evaluated here.
   */
  async findAvailableVehicle(q: AvailableVehicleQueryDto) {
    const route = await this.prisma.route.findUnique({
      where: { id: q.routeId },
      select: { id: true, status: true, categoryId: true },
    });
    if (!route || route.status !== RouteStatus.ACTIVE) {
      this.notFound('ROUTE_NOT_AVAILABLE', `Ruta ${q.routeId} no existe o no está activa`);
    }

    const { start } = serviceDayBounds(q.date);
    const dateOnly = new Date(`${q.date}T00:00:00.000Z`);
    const schedule = await this.prisma.schedule.findFirst({
      where: {
        id: q.scheduleId,
        routeId: q.routeId,
        active: true,
        dayOfWeek: dayOfWeekOf(q.date),
        exceptions: { none: { date: dateOnly } },
      },
    });
    if (!schedule) {
      this.notFound('SCHEDULE_NOT_OPERATING', `El horario ${q.scheduleId} no opera en la ruta ${q.routeId} el ${q.date}`);
    }

    const seats = q.seats ?? 1;
    const where: Prisma.VehicleWhereInput = {
      status: 'ACTIVE',
      driverId: { not: null },
      capacity: { gte: seats },
      AND: [
        { OR: [{ soatExpiresAt: null }, { soatExpiresAt: { gte: dateOnly } }] },
        { OR: [{ rtmExpiresAt: null }, { rtmExpiresAt: { gte: dateOnly } }] },
        ...(route!.categoryId ? [{ OR: [{ categoryId: route!.categoryId }, { categoryId: null }] }] : []),
        ...(q.excludeVehicleIds?.length ? [{ id: { notIn: q.excludeVehicleIds } }] : []),
        ...(q.excludeDriverIds?.length ? [{ driverId: { notIn: q.excludeDriverIds } }] : []),
      ],
    };

    const vehicles = await this.prisma.vehicle.findMany({
      where,
      orderBy: [{ capacity: 'desc' }, { plate: 'asc' }],
    });
    const vehicle =
      vehicles.find((v) => route!.categoryId && v.categoryId === route!.categoryId) ?? vehicles[0];
    if (!vehicle) {
      this.notFound('NO_VEHICLES_AVAILABLE', `No hay vehículos disponibles para el horario ${q.scheduleId} el ${q.date}`);
    }

    return {
      vehicleId: vehicle.id,
      driverId: vehicle.driverId,
      // Seats sellable on this trip come from the unit's configuration
      // (4 passengers in a 5-seat car, 6 in a 7-seat van); the passenger app
      // draws the vehicle from this number.
      capacity: vehicle.capacity,
      vehicleCapacity: vehicle.capacity,
      scheduleCapacity: schedule!.capacity,
      plate: vehicle.plate,
      brand: vehicle.brand,
      model: vehicle.model,
      color: vehicle.color,
      categoryId: vehicle.categoryId,
      routeId: q.routeId,
      scheduleId: q.scheduleId,
      date: q.date,
      departureTime: schedule!.departureTime,
      departureAt: new Date(start.getTime() + toMinutes(schedule!.departureTime) * 60_000).toISOString(),
    };
  }

  // ── Helpers ────────────────────────────────────────────────

  /** ACTIVE and valid at some point of the service-local `date`. */
  private validOn(date: string): Prisma.PricingRuleWhereInput {
    const { start, end } = serviceDayBounds(date);
    return {
      status: PricingRuleStatus.ACTIVE,
      validFrom: { lt: end },
      OR: [{ validTo: null }, { validTo: { gte: start } }],
    };
  }

  private peakHoursOf(rule: PricingRule) {
    const raw = Array.isArray(rule.peakHours)
      ? (rule.peakHours as Array<{ start: string; end: string; multiplier: number | string }>)
      : DEFAULT_PEAK_HOURS;
    return raw.map((w) => ({ start: w.start, end: w.end, multiplier: String(Number(w.multiplier)) }));
  }

  private async getParam(key: string): Promise<string | null> {
    const p = await this.prisma.systemParameter.findUnique({ where: { key } });
    return p?.value ?? null;
  }

  /** `platform_fee_percentage` (e.g. "15") as a fraction (0.15), or null if unset. */
  private async platformPctFromParams(): Promise<Prisma.Decimal | null> {
    const v = await this.getParam(PLATFORM_FEE_PARAM);
    if (v === null || Number.isNaN(Number(v))) return null;
    return new Prisma.Decimal(v).div(100);
  }

  private notFound(type: string, detail: string): never {
    throw new HttpException(
      { type, title: 'No encontrado', status: 404, detail, instance: '/api/v1/internal' },
      HttpStatus.NOT_FOUND,
    );
  }

  /** Vehicle shown to passengers (booking seat map): no document dates. */
  async getVehicle(id: string) {
    const v = await this.prisma.vehicle.findUnique({ where: { id } });
    if (!v) {
      throw new HttpException(
        { type: 'VEHICLE_NOT_FOUND', title: 'Vehículo no encontrado', status: 404, detail: `El vehículo ${id} no existe`, instance: `/api/v1/internal/vehicles/${id}` },
        HttpStatus.NOT_FOUND,
      );
    }
    const { soatExpiresAt: _s, rtmExpiresAt: _r, ...pub } = toDriverVehicleResponse(v);
    return pub;
  }

  /** System parameter for other services; 404 RFC 7807 when missing. */
  async getSystemParameter(key: string) {
    const param = await this.prisma.systemParameter.findUnique({ where: { key } });
    if (!param) {
      throw new NotFoundException({
        type: 'PARAMETER_NOT_FOUND',
        title: 'Parámetro no encontrado',
        status: 404,
        detail: `El parámetro '${key}' no existe en el sistema`,
      });
    }
    return { key: param.key, value: param.value, updatedAt: param.updatedAt };
  }
}
