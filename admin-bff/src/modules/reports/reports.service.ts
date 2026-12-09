import { Injectable, Logger } from '@nestjs/common';
import { PaymentServiceClient, RevenueData } from '../../clients/payment.client';
import { CatalogServiceClient } from '../../clients/catalog.client';

@Injectable()
export class AdminReportsService {
  private readonly logger = new Logger(AdminReportsService.name);

  constructor(
    private readonly paymentClient: PaymentServiceClient,
    private readonly catalogClient: CatalogServiceClient,
  ) {}

  async getRevenueReport(
    from: string,
    to: string,
    groupBy?: string,
  ): Promise<RevenueData & { routes?: unknown[] }> {
    const revenue = await this.paymentClient.getRevenueReport(
      from,
      to,
      groupBy,
    );

    const result = revenue ?? {
      total: 0,
      currency: 'USD',
      period: `${from}/${to}`,
    };

    // If groupBy=route, enrich with route names
    if (groupBy === 'route') {
      const routes = await this.catalogClient.getRoutes();
      return { ...result, routes };
    }

    return result;
  }
}
