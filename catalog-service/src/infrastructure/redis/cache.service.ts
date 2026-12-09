import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { createHash } from 'crypto';
import { RedisService } from './redis.service';

@Injectable()
export class CacheService implements OnModuleInit {
  private readonly logger = new Logger(CacheService.name);

  constructor(private readonly redis: RedisService) {}

  async onModuleInit(): Promise<void> {
    await this.redis.ensureInitialized();
    await this.redis.subscribe('catalog:invalidate', (message: string) => {
      this.logger.log(`Cache invalidation received: ${message}`);
      const { pattern } = JSON.parse(message) as { pattern: string };
      this.redis.delPattern(pattern).catch((err: Error) => {
        this.logger.error(`Failed to invalidate cache pattern ${pattern}`, err.stack);
      });
    });
  }

  async getOrSet<T>(
    key: string,
    ttlSeconds: number,
    factory: () => Promise<T>,
  ): Promise<T> {
    const cached = await this.redis.get(key);
    if (cached) {
      return JSON.parse(cached) as T;
    }

    const result = await factory();
    await this.redis.set(key, JSON.stringify(result), ttlSeconds);
    return result;
  }

  async invalidate(pattern: string): Promise<void> {
    await this.redis.delPattern(pattern);
    await this.redis.publish(
      'catalog:invalidate',
      JSON.stringify({ pattern }),
    );
  }

  hashParams(params: Record<string, unknown>): string {
    const sorted = JSON.stringify(params, Object.keys(params).sort());
    return createHash('md5').update(sorted).digest('hex').slice(0, 12);
  }
}
