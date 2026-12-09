/** catalog-service pricing rule as returned by /api/v1/admin/pricing-rules (Decimals as strings). */
export interface CatalogPricingRule {
  id: string;
  ruleKey: string;
  name: string;
  baseFare: string;
  perKmRate: string;
  perMinuteRate: string;
  minimumFare: string;
  version: number;
  status: 'ACTIVE' | 'HISTORICAL' | 'DRAFT';
  validFrom: string;
  validTo: string | null;
  categoryId: string | null;
  createdAt: string;
  mode: 'SHARED' | 'PRIVATE';
  routeId: string | null;
  perStopFee: string;
  holidayMultiplier: string;
  peakHours: PeakWindow[] | null;
  platformPct: string | null;
  /** Shared formula: multiplier by expected passengers ("4" = 4 or more). NULL = defaults. */
  occupancyMultipliers?: Partial<Record<OccupancyKey, number | string>> | null;
  /** Private rides. */
  categoryMultiplier?: string;
  /** Fraction of the fare (0.25 = 25%) charged 22:00–06:00. */
  nightSurchargePct?: string;
  airportFee?: string;
}

export interface PeakWindow {
  start: string;
  end: string;
  multiplier: number;
}

export type OccupancyKey = '1' | '2' | '3' | '4';
const OCCUPANCY_KEYS: OccupancyKey[] = ['1', '2', '3', '4'];

const num = (v: string | number | null | undefined, fallback = 0) =>
  v === null || v === undefined || v === '' ? fallback : Number(v);

/** Default peak windows applied by pricing-service when a rule has none (catalog DEFAULT_PEAK_HOURS). */
export const DEFAULT_PEAK_WINDOWS: PeakWindow[] = [
  { start: '07:00', end: '09:00', multiplier: 1.25 },
  { start: '17:00', end: '19:00', multiplier: 1.25 },
];
export const DEFAULT_PEAK = DEFAULT_PEAK_WINDOWS[0];

/** Occupancy multipliers applied when a rule has none (catalog DEFAULT_OCCUPANCY_MULTIPLIERS). */
export const DEFAULT_OCCUPANCY: Record<OccupancyKey, number> = { '1': 2.0, '2': 1.5, '3': 1.2, '4': 1.0 };

/** Stored occupancy multipliers merged over the defaults. */
export function occupancyOf(raw: CatalogPricingRule['occupancyMultipliers']): Record<OccupancyKey, number> {
  const out = { ...DEFAULT_OCCUPANCY };
  if (raw && typeof raw === 'object') {
    for (const k of OCCUPANCY_KEYS) {
      const v = Number(raw[k]);
      if (Number.isFinite(v) && v > 0) out[k] = v;
    }
  }
  return out;
}

const round = (v: number, decimals: number) => Math.round(v * 10 ** decimals) / 10 ** decimals;

/**
 * Shared-route rule → admin-web `PricingRule`. The form edits the first peak
 * window; occupancy multipliers only apply to routes priced by formula (a
 * route with its own price per seat is a flat fixed fare).
 */
export function toRoutePricing(rule: CatalogPricingRule) {
  const peak = rule.peakHours === null ? DEFAULT_PEAK : rule.peakHours[0];
  const occ = occupancyOf(rule.occupancyMultipliers);
  return {
    id: rule.id,
    routeId: rule.routeId,
    version: rule.version,
    baseFare: num(rule.baseFare),
    perKmFee: num(rule.perKmRate),
    perStopFee: num(rule.perStopFee),
    minimumFare: num(rule.minimumFare),
    multiplier1Pax: occ['1'],
    multiplier2Pax: occ['2'],
    multiplier3Pax: occ['3'],
    multiplier4Pax: occ['4'],
    peakHoursStart: peak?.start,
    peakHoursEnd: peak?.end,
    peakMultiplier: peak?.multiplier ?? 1,
    holidayMultiplier: num(rule.holidayMultiplier, 1),
    status: rule.status === 'ACTIVE' ? 'ACTIVE' : 'ARCHIVED',
    createdAt: rule.createdAt,
  };
}

export interface RoutePricingInput {
  baseFare: number;
  perKmFee: number;
  multiplier1Pax?: number;
  multiplier2Pax?: number;
  multiplier3Pax?: number;
  multiplier4Pax?: number;
  peakHoursStart?: string;
  peakHoursEnd?: string;
  peakMultiplier?: number;
  holidayMultiplier?: number;
}

/**
 * admin-web route pricing form → catalog rule fields (create/update).
 * `current` is the rule being replaced (or the one inherited): values the form
 * does not show — other occupancy keys, peak windows after the first — are
 * carried over instead of being dropped.
 */
export function fromRoutePricing(input: RoutePricingInput, current?: CatalogPricingRule | null) {
  const fields: Record<string, unknown> = {
    baseFare: input.baseFare,
    perKmRate: input.perKmFee,
  };
  if (input.holidayMultiplier !== undefined) fields.holidayMultiplier = input.holidayMultiplier;

  const occInput: Record<OccupancyKey, number | undefined> = {
    '1': input.multiplier1Pax,
    '2': input.multiplier2Pax,
    '3': input.multiplier3Pax,
    '4': input.multiplier4Pax,
  };
  if (OCCUPANCY_KEYS.some((k) => occInput[k] !== undefined)) {
    const occ = occupancyOf(current?.occupancyMultipliers);
    for (const k of OCCUPANCY_KEYS) if (occInput[k] !== undefined) occ[k] = occInput[k]!;
    fields.occupancyMultipliers = occ;
  }

  if (input.peakHoursStart && input.peakHoursEnd) {
    const existing = current ? current.peakHours ?? DEFAULT_PEAK_WINDOWS : [];
    fields.peakHours = [
      { start: input.peakHoursStart, end: input.peakHoursEnd, multiplier: input.peakMultiplier ?? 1 },
      ...existing.slice(1).map((w) => ({ start: w.start, end: w.end, multiplier: Number(w.multiplier) })),
    ];
  }
  return fields;
}

/** Private rule → admin-web `PrivatePricingRule` (percentages 0-100). */
export function toPrivatePricing(rule: CatalogPricingRule, categoryNames: Map<string, string>, defaultPlatformPct: number) {
  return {
    id: rule.id,
    categoryId: rule.categoryId ?? '',
    categoryName: rule.categoryId ? categoryNames.get(rule.categoryId) ?? rule.categoryId : 'General (todas)',
    baseFare: num(rule.baseFare),
    perKmRate: num(rule.perKmRate),
    perMinRate: num(rule.perMinuteRate),
    minFare: num(rule.minimumFare),
    categoryMultiplier: num(rule.categoryMultiplier, 1),
    nightSurchargePercent: round(num(rule.nightSurchargePct) * 100, 2),
    airportFee: num(rule.airportFee),
    platformFeePercent: round(num(rule.platformPct, defaultPlatformPct) * 100, 2),
    version: rule.version,
    status: rule.status === 'ACTIVE' ? 'ACTIVE' : 'HISTORICAL',
    validFrom: rule.validFrom,
    validTo: rule.validTo ?? undefined,
    createdAt: rule.createdAt,
  };
}

export interface PrivatePricingInput {
  categoryId: string;
  baseFare: number;
  perKmRate: number;
  perMinRate: number;
  minFare: number;
  categoryMultiplier?: number;
  nightSurchargePercent?: number;
  airportFee?: number;
  platformFeePercent: number;
}

/** admin-web private pricing form → catalog rule fields (percentages → fractions). */
export function fromPrivatePricing(input: PrivatePricingInput) {
  const fields: Record<string, unknown> = {
    baseFare: input.baseFare,
    perKmRate: input.perKmRate,
    perMinuteRate: input.perMinRate,
    minimumFare: input.minFare,
    platformPct: round(input.platformFeePercent / 100, 4),
  };
  if (input.categoryMultiplier !== undefined) fields.categoryMultiplier = input.categoryMultiplier;
  if (input.nightSurchargePercent !== undefined) fields.nightSurchargePct = round(input.nightSurchargePercent / 100, 4);
  if (input.airportFee !== undefined) fields.airportFee = input.airportFee;
  return fields;
}
