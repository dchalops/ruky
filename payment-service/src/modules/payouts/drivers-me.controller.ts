import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
} from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { EarningsService, BUSINESS_TZ } from '../earnings/earnings.service';
import { PayoutsService } from './payouts.service';
import { EarningsQueryDto, RequestPayoutDto } from './dto/payout.dto';

const MAX_RANGE_DAYS = 366;

/**
 * Driver self-service earnings and payouts. Kong routes
 * /api/v1/drivers/me/earnings and /api/v1/drivers/me/payouts to payment-service.
 */
@Controller('api/v1/drivers/me')
@Roles('DRIVER')
export class DriversMeController {
  constructor(
    private readonly earnings: EarningsService,
    private readonly payouts: PayoutsService,
  ) {}

  /**
   * {totalEarnings, totalTrips, totalTips, periodStart, periodEnd, currency,
   *  dailyBreakdown: [{date, earnings, trips, tips}],
   *  balance: {available, pending, totalEarned, currency}}
   */
  @Get('earnings')
  async getEarnings(
    @CurrentUser('userId') driverId: string,
    @Query() query: EarningsQueryDto,
  ) {
    const to = query.to ?? localToday();
    const from = query.from ?? shiftDays(to, -7);
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    if (Number.isNaN(days) || days < 0) {
      throw new BadRequestException('`from` must be on or before `to`');
    }
    if (days > MAX_RANGE_DAYS) {
      throw new BadRequestException(`Range too large (max ${MAX_RANGE_DAYS} days)`);
    }
    return this.earnings.summary(driverId, from, to);
  }

  /** Array of {id, amount, currency, status, source, requestedAt, processedAt, bankAccount}. */
  @Get('payouts')
  async listPayouts(@CurrentUser('userId') driverId: string) {
    return this.payouts.listForDriver(driverId);
  }

  @Post('payouts')
  @HttpCode(HttpStatus.CREATED)
  async requestPayout(
    @CurrentUser('userId') driverId: string,
    @Body() dto: RequestPayoutDto,
  ) {
    return this.payouts.requestPayout(driverId, dto.amount);
  }
}

function localToday(): string {
  // en-CA formats as YYYY-MM-DD
  return new Date().toLocaleDateString('en-CA', { timeZone: BUSINESS_TZ });
}

function shiftDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
