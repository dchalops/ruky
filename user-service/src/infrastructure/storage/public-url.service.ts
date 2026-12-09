import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Path prefix under which avatars are served (public, inside the Kong /api/v1/users route). */
export const AVATAR_PUBLIC_PREFIX = '/api/v1/users/avatars/';

/**
 * Stored URLs are relative paths (e.g. /api/v1/users/avatars/x.jpg). When
 * PUBLIC_FILES_BASE_URL is configured they are returned as absolute URLs;
 * otherwise clients resolve them against their API base URL.
 */
@Injectable()
export class PublicUrlService {
  private readonly base: string;

  constructor(config: ConfigService) {
    this.base = (config.get<string>('PUBLIC_FILES_BASE_URL') || '').replace(/\/$/, '');
  }

  toPublic(url: string | null | undefined): string | null {
    if (!url) return null;
    if (/^https?:\/\//i.test(url) || !this.base) return url;
    return `${this.base}${url.startsWith('/') ? '' : '/'}${url}`;
  }
}
