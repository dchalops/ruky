import { Controller, Get } from '@nestjs/common';
import { Public } from '../../common/decorators/public.decorator';
import { CircuitBreakerService } from '../../infrastructure/circuit-breaker/circuit-breaker.service';

@Controller('metrics')
export class MetricsController {
  constructor(private readonly cbService: CircuitBreakerService) {}

  @Get()
  @Public()
  getMetrics() {
    return {
      circuitBreakers: this.cbService.getMetrics(),
      timestamp: new Date().toISOString(),
    };
  }
}
