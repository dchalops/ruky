import { DriverDocType } from '@prisma/client';
import {
  computeKycStatus,
  DocLike,
  effectiveDocStatus,
  expiredRequiredTypes,
  latestPerType,
  parseRequiredTypes,
} from '../../src/modules/drivers/kyc.policy';

const REQUIRED: DriverDocType[] = ['LICENSE', 'ID_CARD', 'PHOTO'];
const NOW = new Date('2026-11-17T12:00:00Z');

const doc = (
  type: DriverDocType,
  status: DocLike['status'],
  uploadedAt = '2026-11-01T00:00:00Z',
  expiryDate: string | null = null,
): DocLike => ({
  type,
  status,
  uploadedAt: new Date(uploadedAt),
  expiryDate: expiryDate ? new Date(`${expiryDate}T00:00:00Z`) : null,
});

describe('kyc.policy', () => {
  it('latestPerType keeps the most recent upload of each type', () => {
    const old = doc('LICENSE', 'REJECTED', '2026-10-01T00:00:00Z');
    const fresh = doc('LICENSE', 'PENDING', '2026-11-10T00:00:00Z');
    const map = latestPerType([fresh, old]);
    expect(map.get('LICENSE')).toBe(fresh);
  });

  it('is PENDING while a required document is missing', () => {
    expect(computeKycStatus([doc('LICENSE', 'APPROVED'), doc('ID_CARD', 'APPROVED')], REQUIRED, NOW)).toBe('PENDING');
  });

  it('is APPROVED when every required document is approved', () => {
    const docs = REQUIRED.map((t) => doc(t, 'APPROVED'));
    expect(computeKycStatus(docs, REQUIRED, NOW)).toBe('APPROVED');
  });

  it('is REJECTED when any required document is rejected', () => {
    const docs = [doc('LICENSE', 'APPROVED'), doc('ID_CARD', 'REJECTED'), doc('PHOTO', 'PENDING')];
    expect(computeKycStatus(docs, REQUIRED, NOW)).toBe('REJECTED');
  });

  it('a newer upload supersedes an older rejection', () => {
    const docs = [
      doc('LICENSE', 'APPROVED'),
      doc('PHOTO', 'APPROVED'),
      doc('ID_CARD', 'REJECTED', '2026-10-01T00:00:00Z'),
      doc('ID_CARD', 'PENDING', '2026-11-12T00:00:00Z'),
    ];
    expect(computeKycStatus(docs, REQUIRED, NOW)).toBe('PENDING');
  });

  it('ignores non-required document types', () => {
    const docs = [...REQUIRED.map((t) => doc(t, 'APPROVED')), doc('SOAT', 'REJECTED')];
    expect(computeKycStatus(docs, REQUIRED, NOW)).toBe('APPROVED');
  });

  it('reports approved documents past their expiry date as EXPIRED and blocks approval', () => {
    const expired = doc('LICENSE', 'APPROVED', '2026-01-01T00:00:00Z', '2026-11-16');
    expect(effectiveDocStatus(expired, NOW)).toBe('EXPIRED');
    expect(effectiveDocStatus(doc('LICENSE', 'APPROVED', undefined, '2026-11-17'), NOW)).toBe('APPROVED');
    const docs = [expired, doc('ID_CARD', 'APPROVED'), doc('PHOTO', 'APPROVED')];
    expect(computeKycStatus(docs, REQUIRED, NOW)).toBe('PENDING');
    expect(expiredRequiredTypes(docs, REQUIRED, NOW)).toEqual(['LICENSE']);
  });

  it('parseRequiredTypes drops unknown values and normalises case', () => {
    expect(parseRequiredTypes(' license, id_card ,FOO,PHOTO')).toEqual(['LICENSE', 'ID_CARD', 'PHOTO']);
    expect(parseRequiredTypes(undefined)).toEqual([]);
  });
});
