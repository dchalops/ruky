import { Injectable, Logger } from '@nestjs/common';
import CircuitBreaker from 'opossum';

export interface CircuitBreakerOptions {
  name: string;
  timeout?: number;
  errorThresholdPercentage?: number;
  resetTimeout?: number;
  rollingCountTimeout?: number;
}

export interface CircuitMetrics {
  name: string;
  state: string;
  successes: number;
  failures: number;
  rejects: number;
  timeouts: number;
}

@Injectable()
export class CircuitBreakerService {
  private readonly logger = new Logger(CircuitBreakerService.name);
  private readonly breakers = new Map<string, CircuitBreaker>();

  create<T>(
    fn: (...args: any[]) => Promise<T>,
    options: CircuitBreakerOptions,
  ): CircuitBreaker<any[], T> {
    const breaker = new CircuitBreaker(fn, {
      timeout: options.timeout ?? 2000,
      errorThresholdPercentage: options.errorThresholdPercentage ?? 50,
      resetTimeout: options.resetTimeout ?? 10000,
      rollingCountTimeout: options.rollingCountTimeout ?? 10000,
      volumeThreshold: 5,
    });

    breaker.on('open', () => {
      this.logger.warn(`Circuit OPEN: ${options.name}`);
    });

    breaker.on('halfOpen', () => {
      this.logger.log(`Circuit HALF-OPEN: ${options.name}`);
    });

    breaker.on('close', () => {
      this.logger.log(`Circuit CLOSED: ${options.name}`);
    });

    this.breakers.set(options.name, breaker);
    return breaker;
  }

  getMetrics(): CircuitMetrics[] {
    const metrics: CircuitMetrics[] = [];
    for (const [name, breaker] of this.breakers.entries()) {
      const stats = breaker.stats;
      metrics.push({
        name,
        state: breaker.opened ? 'OPEN' : breaker.halfOpen ? 'HALF_OPEN' : 'CLOSED',
        successes: stats.successes,
        failures: stats.failures,
        rejects: stats.rejects,
        timeouts: stats.timeouts,
      });
    }
    return metrics;
  }

  getBreaker(name: string): CircuitBreaker | undefined {
    return this.breakers.get(name);
  }
}
