import { DocReviewStatus, DriverDocType, KycStatus } from '@prisma/client';

export type EffectiveDocStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';

export interface DocLike {
  type: DriverDocType;
  status: DocReviewStatus;
  expiryDate: Date | null;
  uploadedAt: Date;
}

/** Most recent upload per document type (newer uploads supersede older ones). */
export function latestPerType<T extends DocLike>(docs: T[]): Map<DriverDocType, T> {
  const map = new Map<DriverDocType, T>();
  for (const d of docs) {
    const current = map.get(d.type);
    if (!current || d.uploadedAt.getTime() > current.uploadedAt.getTime()) {
      map.set(d.type, d);
    }
  }
  return map;
}

/** APPROVED documents whose expiry date is before today are reported as EXPIRED. */
export function effectiveDocStatus(doc: DocLike, now: Date = new Date()): EffectiveDocStatus {
  if (doc.status === 'APPROVED' && doc.expiryDate) {
    const today = now.toISOString().slice(0, 10);
    if (doc.expiryDate.toISOString().slice(0, 10) < today) return 'EXPIRED';
  }
  return doc.status;
}

/**
 * KYC derived from the latest document of every required type:
 *  - any required document REJECTED            → REJECTED (driver must re-upload)
 *  - every required document APPROVED (valid)  → APPROVED
 *  - otherwise (missing / pending / expired)   → PENDING
 */
export function computeKycStatus(
  docs: DocLike[],
  required: DriverDocType[],
  now: Date = new Date(),
): KycStatus {
  const latest = latestPerType(docs);
  const statuses = required.map((t) => {
    const d = latest.get(t);
    return d ? effectiveDocStatus(d, now) : 'MISSING';
  });
  if (statuses.includes('REJECTED')) return 'REJECTED';
  if (statuses.every((s) => s === 'APPROVED')) return 'APPROVED';
  return 'PENDING';
}

/** Required types whose latest document is approved but past its expiry date. */
export function expiredRequiredTypes(
  docs: DocLike[],
  required: DriverDocType[],
  now: Date = new Date(),
): DriverDocType[] {
  const latest = latestPerType(docs);
  return required.filter((t) => {
    const d = latest.get(t);
    return !!d && effectiveDocStatus(d, now) === 'EXPIRED';
  });
}

export function parseRequiredTypes(raw: string | undefined): DriverDocType[] {
  const valid = new Set<string>(Object.values(DriverDocType));
  return (raw || '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter((s): s is DriverDocType => valid.has(s));
}
