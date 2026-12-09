import { bucketEnd } from '../../src/modules/payments/payments.controller';

describe('bucketEnd', () => {
  it('ends a day bucket at the next day', () => {
    expect(bucketEnd('2026-11-17', 'day', '2026-11-30')).toBe('2026-11-18');
  });

  it('ends a week bucket 7 days later', () => {
    expect(bucketEnd('2026-11-09', 'week', '2026-12-31')).toBe('2026-11-16');
  });

  it('ends a month bucket at the first day of next month, across years', () => {
    expect(bucketEnd('2026-12-01', 'month', '2027-03-31')).toBe('2027-01-01');
  });

  it('caps the last bucket at the day after the report end', () => {
    expect(bucketEnd('2026-11-01', 'month', '2026-11-18')).toBe('2026-11-19');
    expect(bucketEnd('2026-11-16', 'week', '2026-11-18')).toBe('2026-11-19');
  });
});
