import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AdminPaymentsService } from './admin-payments.service';
import {
  AdminRefundDto,
  RejectTransferDto,
  ListAdminPaymentsQuery,
  PaymentIdParam,
  RevenueQuery,
} from './dto/admin.dto';

/**
 * SERVICE = admin-bff's own short-lived token ({sub:"admin-bff", role:"SERVICE"})
 * for calls without an admin user context. Allowed on read-only endpoints only.
 */
const STAFF_READ = ['ADMIN', 'SUPER_ADMIN', 'SERVICE'];
const STAFF_WRITE = ['ADMIN', 'SUPER_ADMIN'];

/**
 * Staff endpoints proxied by admin-bff (replace PaymentsStubController /
 * ReportsStubController). Not routed by Kong.
 */
@Controller('api/v1/admin/payments')
export class AdminPaymentsController {
  constructor(private readonly service: AdminPaymentsService) {}

  /** {data: AdminPayment[], total, page, limit, totalPages} */
  @Get()
  @Roles(...STAFF_READ)
  async list(@Query() query: ListAdminPaymentsQuery) {
    return this.service.list(query);
  }

  @Get(':paymentId')
  @Roles(...STAFF_READ)
  async get(@Param() params: PaymentIdParam) {
    return this.service.get(params.paymentId);
  }

  /** Body optional: {amount?, reason?}; default refunds the remaining amount. Never SERVICE. */
  @Post(':paymentId/refund')
  @Roles(...STAFF_WRITE)
  @HttpCode(HttpStatus.OK)
  async refund(
    @Param() params: PaymentIdParam,
    @Body() dto: AdminRefundDto,
    @CurrentUser('userId') adminId: string,
  ) {
    return this.service.refund(params.paymentId, dto ?? {}, adminId);
  }

  /** Bank transfer received: PENDING_VERIFICATION → SUCCEEDED. */
  @Post(':paymentId/verify')
  @Roles(...STAFF_WRITE)
  @HttpCode(HttpStatus.OK)
  async verifyTransfer(@Param() params: PaymentIdParam, @CurrentUser('userId') adminId: string) {
    return this.service.verifyTransfer(params.paymentId, adminId);
  }

  /** Bank transfer not received / invalid: REJECTED and the booking is cancelled. */
  @Post(':paymentId/reject')
  @Roles(...STAFF_WRITE)
  @HttpCode(HttpStatus.OK)
  async rejectTransfer(
    @Param() params: PaymentIdParam,
    @Body() dto: RejectTransferDto,
    @CurrentUser('userId') adminId: string,
  ) {
    return this.service.rejectTransfer(params.paymentId, dto.reason, adminId);
  }
}

@Controller('api/v1/admin/reports')
export class AdminReportsController {
  constructor(private readonly service: AdminPaymentsService) {}

  /** {data: [{period, revenue, grossRevenue, refunds, ...}], from, to, groupBy, currency, timezone, totals} */
  @Get('revenue')
  @Roles(...STAFF_READ)
  async revenue(@Query() query: RevenueQuery) {
    return this.service.revenue(query);
  }
}

/**
 * Contract used by admin-bff PaymentServiceClient (getRevenueTodayUsd /
 * getRevenueReport): GET /api/v1/payments/revenue?from&to[&groupBy]
 * → {total, currency, period, breakdown: [{label, amount}], ...}.
 */
@Controller('api/v1/payments')
export class PaymentsRevenueController {
  constructor(private readonly service: AdminPaymentsService) {}

  @Get('revenue')
  @Roles(...STAFF_READ)
  async revenue(@Query() query: RevenueQuery) {
    const report = await this.service.revenue(query);
    return {
      total: report.totals.revenue,
      currency: report.currency,
      period: report.from === report.to ? report.from : `${report.from}/${report.to}`,
      breakdown: report.data.map((d) => ({ label: d.period, amount: d.revenue })),
      grossRevenue: report.totals.grossRevenue,
      refunds: report.totals.refunds,
      transactions: report.totals.transactions,
      from: report.from,
      to: report.to,
      groupBy: report.groupBy,
    };
  }
}
