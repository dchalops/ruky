import {
  DEFAULT_DIGITS,
  DEFAULT_HOURS,
  PicoPlacaConfig,
  conflictMessage,
  firstConflict,
  lastDigit,
  parseDigits,
  parseHours,
  spansForDay,
} from '../../src/modules/pico-placa/pico-placa.policy';

// 2026-12-07 is a Monday. Ecuador = UTC-5 → 06:00 local = 11:00Z.
const MONDAY_0700_LOCAL = new Date('2026-12-07T12:00:00Z');
const cfg = (o: Partial<PicoPlacaConfig> = {}): PicoPlacaConfig => ({
  enabled: true,
  windows: parseHours(DEFAULT_HOURS),
  digits: parseDigits(DEFAULT_DIGITS),
  ...o,
});
const noHolidays = () => false;

describe('pico y placa policy', () => {
  it('parses hours and digits (Quito defaults)', () => {
    expect(parseHours('06:00-09:30,16:00-20:00')).toEqual([
      [360, 570],
      [960, 1200],
    ]);
    const d = parseDigits('LUN:1,2;MAR:3,4;MIE:5,6;JUE:7,8;VIE:9,0');
    expect(d.get(1)).toEqual([1, 2]);
    expect(d.get(5)).toEqual([9, 0]);
    expect(d.has(6)).toBe(false);
  });

  it('rejects malformed parameters', () => {
    expect(() => parseHours('09:30-06:00')).toThrow();
    expect(() => parseHours('6-9')).toThrow();
    expect(() => parseDigits('XYZ:1')).toThrow();
    expect(() => parseDigits('LUN:12')).toThrow();
  });

  it('takes the last digit of the plate', () => {
    expect(lastDigit('PBA-1234')).toBe(4);
    expect(lastDigit('PBN5502')).toBe(2);
    expect(lastDigit('ABC')).toBeNull();
  });

  it('restricts plates ending in 1/2 on Monday in both windows (Ecuador time)', () => {
    const spans = spansForDay(cfg(), 'PBA-1231', MONDAY_0700_LOCAL, noHolidays);
    expect(spans.map((s) => [s.startLocal, s.endLocal])).toEqual([
      ['06:00', '09:30'],
      ['16:00', '20:00'],
    ]);
    expect(spans[0].start).toBe('2026-12-07T11:00:00.000Z');
    expect(spansForDay(cfg(), 'PBA-1233', MONDAY_0700_LOCAL, noHolidays)).toEqual([]);
  });

  it('does not apply on holidays, weekends or when disabled', () => {
    expect(spansForDay(cfg(), 'PBA-1231', MONDAY_0700_LOCAL, (d) => d === '2026-12-07')).toEqual([]);
    expect(spansForDay(cfg(), 'PBA-1231', new Date('2026-12-06T12:00:00Z'), noHolidays)).toEqual([]); // Sunday
    expect(spansForDay(cfg({ enabled: false }), 'PBA-1231', MONDAY_0700_LOCAL, noHolidays)).toEqual([]);
  });

  it('finds conflicts for an instant or a trip interval', () => {
    // 07:00 local: inside the morning window.
    expect(firstConflict(cfg(), 'PBA-1231', MONDAY_0700_LOCAL, MONDAY_0700_LOCAL, noHolidays)?.startLocal).toBe('06:00');
    // 10:00–11:00 local: free.
    const ten = new Date('2026-12-07T15:00:00Z');
    expect(firstConflict(cfg(), 'PBA-1231', ten, new Date('2026-12-07T16:00:00Z'), noHolidays)).toBeNull();
    // 15:30–16:30 local: the trip runs into the afternoon window.
    const c = firstConflict(cfg(), 'PBA-1231', new Date('2026-12-07T20:30:00Z'), new Date('2026-12-07T21:30:00Z'), noHolidays);
    expect(c?.startLocal).toBe('16:00');
    expect(conflictMessage('PBA-1231', c!, new Date('2026-12-07T20:30:00Z'))).toContain('hoy de 16:00 a 20:00');
  });

  it('checks every day an interval touches (crossing midnight into Monday)', () => {
    // Sunday 23:00 local → Monday 07:00 local.
    const c = firstConflict(cfg(), 'PBA-1232', new Date('2026-12-07T04:00:00Z'), MONDAY_0700_LOCAL, noHolidays);
    expect(c?.start).toBe('2026-12-07T11:00:00.000Z');
  });
});
