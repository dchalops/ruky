import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, timingSafeEqual } from 'crypto';
import { PublicUrlService } from './public-url.service';

export const DOCUMENT_FILE_PATH = (id: string) => `/api/v1/users/drivers/documents/${id}/file`;

/**
 * Short-lived HMAC-signed download URLs for driver documents (PII), so that
 * clients can render them in <img>/image widgets without exposing a public
 * URL (same idea as S3 pre-signed URLs).
 */
@Injectable()
export class SignedUrlService {
  private readonly key: Buffer;
  private readonly ttlSeconds: number;

  constructor(config: ConfigService, private readonly urls: PublicUrlService) {
    const explicit = config.get<string>('FILE_URL_SIGNING_SECRET');
    this.key = explicit
      ? Buffer.from(explicit)
      : createHash('sha256').update(`file-url:${config.getOrThrow<string>('JWT_ACCESS_SECRET')}`).digest();
    this.ttlSeconds = Number(config.get('FILE_URL_TTL_SECONDS') ?? 900);
  }

  private sign(resourceId: string, exp: number): string {
    return createHmac('sha256', this.key).update(`${resourceId}.${exp}`).digest('hex');
  }

  documentUrl(documentId: string, now: number = Date.now()): string {
    const exp = Math.floor(now / 1000) + this.ttlSeconds;
    const path = `${DOCUMENT_FILE_PATH(documentId)}?exp=${exp}&sig=${this.sign(documentId, exp)}`;
    return this.urls.toPublic(path)!;
  }

  verify(resourceId: string, exp: string | undefined, sig: string | undefined, now: number = Date.now()): boolean {
    if (!exp || !sig || !/^\d+$/.test(exp) || !/^[0-9a-f]{64}$/.test(sig)) return false;
    if (Number(exp) * 1000 < now) return false;
    const expected = Buffer.from(this.sign(resourceId, Number(exp)), 'hex');
    const given = Buffer.from(sig, 'hex');
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}
