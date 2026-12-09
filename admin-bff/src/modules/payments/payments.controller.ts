import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Roles } from '../../common/decorators/roles.decorator';
import { ServiceProxy } from '../../common/proxy/service-proxy';
import { RevenueQueryDto } from './payments.dto';

interface RevenueRow {
  period: string; // bucket start, YYYY-MM-DD (America/Guayaquil)
  revenue: number;
  trips: number;
  bookings: number;
  [key: string]: unknown;
}

const CANCELLED_STATUSES = 'CANCELLED_CLIENT,CANCELLED_SYSTEM';

/** Start of the bucket after `period` (exclusive end), capped at the day after `to`. */
export function bucketEnd(period: string, groupBy: 'day' | 'week' | 'month', to: string): string {
  const d = new Date(`${period}T00:00:00Z`);
  if (groupBy === 'day') d.setUTCDate(d.getUTCDate() + 1);
  else if (groupBy === 'week') d.setUTCDate(d.getUTCDate() + 7);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  const end = d.toISOString().slice(0, 10);
  const cap = new Date(`${to}T00:00:00Z`);
  cap.setUTCDate(cap.getUTCDate() + 1);
  const capStr = cap.toISOString().slice(0, 10);
  return end < capStr ? end : capStr;
}

/**
 * Payments and revenue for admin-web. payment-service owns the data and
 * enforces roles (refunds: ADMIN/SUPER_ADMIN only); the admin JWT is forwarded.
 */
@Controller('api/v1/admin')
@Roles('ADMIN', 'SUPER_ADMIN')
export class PaymentsController {
  private readonly payments: ServiceProxy;
  private readonly booking: ServiceProxy;

  constructor(config: ConfigService) {
    this.payments = new ServiceProxy('payment', config.getOrThrow<string>('PAYMENT_SERVICE_URL'));
    this.booking = new ServiceProxy('booking', config.getOrThrow<string>('BOOKING_SERVICE_URL'));
  }

  @Get('payments')
  list(@Query() query: Record<string, unknown>, @Req() req: any) {
    return this.payments.forward({
      method: 'GET',
      path: '/api/v1/admin/payments',
      query,
      authorization: req.headers.authorization,
    });
  }

  @Get('payments/:paymentId')
  get(@Param('paymentId', ParseUUIDPipe) paymentId: string, @Req() req: any) {
    return this.payments.forward({
      method: 'GET',
      path: `/api/v1/admin/payments/${paymentId}`,
      authorization: req.headers.authorization,
    });
  }

  @Post('payments/:paymentId/refund')
  refund(@Param('paymentId', ParseUUIDPipe) paymentId: string, @Body() body: unknown, @Req() req: any) {
    return this.payments.forward({
      method: 'POST',
      path: `/api/v1/admin/payments/${paymentId}/refund`,
      body: body ?? {},
      authorization: req.headers.authorization,
    });
  }

  /** Bank transfer received (payment-service: PENDING_VERIFICATION → SUCCEEDED). */
  @Post('payments/:paymentId/verify')
  verifyTransfer(@Param('paymentId', ParseUUIDPipe) paymentId: string, @Req() req: any) {
    return this.payments.forward({
      method: 'POST',
      path: `/api/v1/admin/payments/${paymentId}/verify`,
      body: {},
      authorization: req.headers.authorization,
    });
  }

  /** Bank transfer rejected {reason}: the booking is cancelled and the passenger notified. */
  @Post('payments/:paymentId/reject')
  rejectTransfer(@Param('paymentId', ParseUUIDPipe) paymentId: string, @Body() body: unknown, @Req() req: any) {
    return this.payments.forward({
      method: 'POST',
      path: `/api/v1/admin/payments/${paymentId}/reject`,
      body: body ?? {},
      authorization: req.headers.authorization,
    });
  }

  /**
   * admin-web expects a bare RevenueReport[] ({period, revenue, trips,
   * bookings, cancellations}). Revenue comes from payment-service;
   * cancellations are counted in booking-service per period (by booking
   * creation date, best effort: 0 if booking-service is unavailable).
   */
  @Get('reports/revenue')
  async revenue(@Query() query: RevenueQueryDto, @Req() req: any): Promise<RevenueRow[]> {
    const groupBy = query.groupBy ?? 'day';
    const report = await this.payments.forward<{ data: RevenueRow[]; to: string }>({
      method: 'GET',
      path: '/api/v1/admin/reports/revenue',
      query: { from: query.from, to: query.to, groupBy },
      authorization: req.headers.authorization,
    });
    const to = query.to ?? report.to;

    return Promise.all(
      (report.data ?? []).map(async (row) => {
        let cancellations = 0;
        try {
          const res = await this.booking.forward<{ count: number }>({
            method: 'GET',
            path: '/api/v1/bookings/count',
            query: {
              status: CANCELLED_STATUSES,
              createdAfter: row.period,
              createdBefore: bucketEnd(row.period, groupBy, to),
            },
            authorization: req.headers.authorization,
          });
          cancellations = res?.count ?? 0;
        } catch {
          // keep 0: the revenue report must render even if booking-service is down
        }
        return { ...row, cancellations };
      }),
    );
  }
}
