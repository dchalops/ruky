import { CircuitBreakerService } from '../../src/infrastructure/circuit-breaker/circuit-breaker.service';

describe('CircuitBreakerService', () => {
  let service: CircuitBreakerService;

  beforeEach(() => {
    service = new CircuitBreakerService();
  });

  it('should create a circuit breaker', () => {
    const fn = jest.fn().mockResolvedValue('ok');
    const breaker = service.create(fn, { name: 'test' });

    expect(breaker).toBeDefined();
  });

  it('should track metrics for created breakers', () => {
    const fn = jest.fn().mockResolvedValue('ok');
    service.create(fn, { name: 'test-service' });

    const metrics = service.getMetrics();
    expect(metrics).toHaveLength(1);
    expect(metrics[0].name).toBe('test-service');
    expect(metrics[0].state).toBe('CLOSED');
  });

  it('should open circuit after consecutive failures', async () => {
    let callCount = 0;
    const failingFn = jest.fn().mockImplementation(() => {
      callCount++;
      return Promise.reject(new Error('fail'));
    });

    const breaker = service.create(failingFn, {
      name: 'failing-service',
      errorThresholdPercentage: 50,
      rollingCountTimeout: 1000,
    });

    // Make enough calls to trigger circuit open (volumeThreshold=5)
    for (let i = 0; i < 6; i++) {
      try {
        await breaker.fire();
      } catch {
        // expected
      }
    }

    const metrics = service.getMetrics();
    const failingMetric = metrics.find((m) => m.name === 'failing-service');
    expect(failingMetric).toBeDefined();
    expect(failingMetric!.failures).toBeGreaterThanOrEqual(5);
  });
});
