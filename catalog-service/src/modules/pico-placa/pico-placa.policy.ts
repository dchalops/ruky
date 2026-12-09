/**
 * Pico y placa (Quito): vehicles may not circulate on weekdays during the
 * restricted hours when the plate's last digit matches the day. Times are in
 * Ecuador (UTC-5, no DST). Not applied on holidays.
 *
 * Parameters (catalog system parameters, editable in the panel):
 *  - PICO_PLACA_ENABLED  "true" | "false"
 *  - PICO_PLACA_HOURS    "06:00-09:30,16:00-20:00"
 *  - PICO_PLACA_DIGITS   "LUN:1,2;MAR:3,4;MIE:5,6;JUE:7,8;VIE:9,0"
 */

export const ECUADOR_OFFSET_MS = -5 * 60 * 60 * 1000;

export const DEFAULT_HOURS = '06:00-09:30,16:00-20:00';
export const DEFAULT_DIGITS = 'LUN:1,2;MAR:3,4;MIE:5,6;JUE:7,8;VIE:9,0';

/** Spanish day codes → JS weekday (0 = Sunday). */
const DAY_CODES: Record<string, number> = { DOM: 0, LUN: 1, MAR: 2, MIE: 3, JUE: 4, VIE: 5, SAB: 6 };
const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

export interface PicoPlacaConfig {
  enabled: boolean;
  /** Minutes from local midnight: [start, end) */
  windows: Array<[number, number]>;
  /** weekday (0-6) → restricted last digits */
  digits: Map<number, number[]>;
}

export interface RestrictedSpan {
  /** ISO instants (UTC) */
  start: string;
  end: string;
  /** "06:00", "09:30" in Ecuador time */
  startLocal: string;
  endLocal: string;
}

const toMinutes = (hhmm: string): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) throw new Error(`Hora inválida: ${hhmm}`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min > 0)) throw new Error(`Hora inválida: ${hhmm}`);
  return h * 60 + min;
};

const hhmm = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** "06:00-09:30,16:00-20:00" → [[360, 570], [960, 1200]]; throws on bad input. */
export function parseHours(value: string): Array<[number, number]> {
  const windows = value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((range) => {
      const [a, b] = range.split('-');
      if (!a || !b) throw new Error(`Rango inválido: ${range}`);
      const start = toMinutes(a);
      const end = toMinutes(b);
      if (end <= start) throw new Error(`El fin debe ser posterior al inicio: ${range}`);
      return [start, end] as [number, number];
    });
  if (!windows.length) throw new Error('Indica al menos un horario');
  return windows;
}

/** "LUN:1,2;MAR:3,4" → Map(1 → [1,2], 2 → [3,4]); throws on bad input. */
export function parseDigits(value: string): Map<number, number[]> {
  const map = new Map<number, number[]>();
  for (const part of value.split(';').map((s) => s.trim()).filter(Boolean)) {
    const [code, list] = part.split(':');
    const day = DAY_CODES[(code ?? '').trim().toUpperCase().replace('É', 'E')];
    if (day === undefined) throw new Error(`Día inválido: ${code} (usa LUN, MAR, MIE, JUE, VIE, SAB, DOM)`);
    const digits = (list ?? '')
      .split(',')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        if (!/^\d$/.test(d)) throw new Error(`Dígito inválido: ${d}`);
        return Number(d);
      });
    map.set(day, digits);
  }
  if (!map.size) throw new Error('Indica al menos un día');
  return map;
}

/** Last digit of a plate ("PBA-1234" → 4), or null. */
export function lastDigit(plate: string): number | null {
  const m = /(\d)\D*$/.exec(plate ?? '');
  return m ? Number(m[1]) : null;
}

/** Ecuador calendar date "YYYY-MM-DD" and weekday of an instant. */
export function localDay(at: Date): { date: string; weekday: number; midnightUtc: number } {
  const local = new Date(at.getTime() + ECUADOR_OFFSET_MS);
  const date = local.toISOString().slice(0, 10);
  const midnightUtc = Date.parse(`${date}T00:00:00Z`) - ECUADOR_OFFSET_MS;
  return { date, weekday: local.getUTCDay(), midnightUtc };
}

/** Restricted spans of a plate on the Ecuador day of `at` (empty if none). */
export function spansForDay(
  cfg: PicoPlacaConfig,
  plate: string,
  at: Date,
  isHoliday: (date: string) => boolean,
): RestrictedSpan[] {
  if (!cfg.enabled) return [];
  const digit = lastDigit(plate);
  if (digit === null) return [];
  const { date, weekday, midnightUtc } = localDay(at);
  if (!(cfg.digits.get(weekday) ?? []).includes(digit)) return [];
  if (isHoliday(date)) return [];
  return cfg.windows.map(([s, e]) => ({
    start: new Date(midnightUtc + s * 60_000).toISOString(),
    end: new Date(midnightUtc + e * 60_000).toISOString(),
    startLocal: hhmm(s),
    endLocal: hhmm(e),
  }));
}

/** First restricted span overlapping [from, to] (to defaults to from), or null. */
export function firstConflict(
  cfg: PicoPlacaConfig,
  plate: string,
  from: Date,
  to: Date,
  isHoliday: (date: string) => boolean,
): RestrictedSpan | null {
  const end = to.getTime() < from.getTime() ? from : to;
  // Walk the Ecuador days the interval touches (midnight to midnight).
  for (let midnight = localDay(from).midnightUtc; midnight <= end.getTime(); midnight += 24 * 3600_000) {
    for (const span of spansForDay(cfg, plate, new Date(midnight + 3600_000), isHoliday)) {
      const s = Date.parse(span.start);
      const e = Date.parse(span.end);
      if (from.getTime() < e && end.getTime() >= s) return span;
    }
  }
  return null;
}

export function dayName(weekday: number): string {
  return DAY_NAMES[weekday] ?? '';
}

/** Driver-facing explanation of a conflict. */
export function conflictMessage(plate: string, span: RestrictedSpan, at: Date): string {
  const { weekday } = localDay(new Date(span.start));
  const sameDay = localDay(at).date === localDay(new Date(span.start)).date;
  return (
    `Pico y placa: tu vehículo ${plate} (termina en ${lastDigit(plate)}) no puede circular ` +
    `${sameDay ? 'hoy' : `el ${dayName(weekday)}`} de ${span.startLocal} a ${span.endLocal}.`
  );
}
