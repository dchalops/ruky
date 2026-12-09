import { Injectable, Logger } from '@nestjs/common';
import {
  DispatchServiceClient,
  DispatchMetrics,
  PaginatedDispatchRequests,
  DispatchRequestSummary,
} from '../../clients/dispatch.client';

@Injectable()
export class DispatchService {
  private readonly logger = new Logger(DispatchService.name);

  constructor(
    private readonly dispatchClient: DispatchServiceClient,
  ) {}

  async getMetrics(): Promise<DispatchMetrics> {
    const metrics = await this.dispatchClient.getMetrics();
    if (!metrics) {
      this.logger.warn('Failed to fetch dispatch metrics, returning defaults');
      return {
        activeTrips: 0,
        avgPickupEtaSeconds: 0,
        acceptanceRate: 0,
        cancellationRate: 0,
      };
    }
    return metrics;
  }

  async getRequests(params: {
    page?: number;
    limit?: number;
    status?: string;
  }): Promise<PaginatedDispatchRequests> {
    const result = await this.dispatchClient.getRequests(params);
    if (!result) {
      this.logger.warn('Failed to fetch dispatch requests, returning empty');
      return { items: [], total: 0, page: params.page ?? 1, limit: params.limit ?? 20 };
    }
    return result;
  }

  async getRequestById(id: string): Promise<DispatchRequestSummary | null> {
    return this.dispatchClient.getRequestById(id);
  }
}
