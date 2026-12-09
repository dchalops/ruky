import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PROMOTION_TYPES, PromotionsService, PromotionType } from './promotions.service';
import { ReferralsService } from './referrals.service';

const TYPES = Object.keys(PROMOTION_TYPES);

export class PromotionDto {
  @IsString()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @IsIn(TYPES)
  type!: PromotionType;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  threshold!: number;

  @IsIn(['ALL_TIME', 'MONTH'])
  period!: 'ALL_TIME' | 'MONTH';

  @IsBoolean()
  repeatable!: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  rewardAmount?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  rewardDays?: number | null;

  @IsBoolean()
  active!: boolean;

  @IsOptional()
  @IsISO8601()
  startsAt?: string | null;

  @IsOptional()
  @IsISO8601()
  endsAt?: string | null;
}

export class RedeemVoucherDto {
  @IsUUID()
  userId!: string;

  @IsUUID()
  requestId!: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  fare!: number;
}

export class RedeemReferralDto {
  @IsString()
  @MaxLength(20)
  code!: string;
}

interface AuthUser {
  userId: string;
  role: string;
}

/** Passengers and drivers: active promotions with their progress. */
@Controller('api/v1/payments')
export class PromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  /** {promotions: [...progress], rideVouchers: [...], commission} */
  @Get('promotions/me')
  mine(@CurrentUser() user: AuthUser) {
    return this.promotions.mine(user.userId, user.role);
  }

  /** dispatch-service when a private ride completes. → {discount} */
  @Post('ride-vouchers/redeem')
  @Roles('SERVICE')
  @HttpCode(HttpStatus.OK)
  redeem(@Body() dto: RedeemVoucherDto) {
    return this.promotions.redeemVoucher(dto);
  }
}

/** Panel → Promociones (through admin-bff). */
@Controller('api/v1/admin/promotions')
@Roles('ADMIN', 'SUPER_ADMIN')
export class AdminPromotionsController {
  constructor(private readonly promotions: PromotionsService) {}

  @Get()
  list() {
    return this.promotions.adminList();
  }

  @Post()
  create(@Body() dto: PromotionDto) {
    return this.promotions.adminCreate(dto);
  }

  @Patch(':id')
  update(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: Partial<PromotionDto>) {
    return this.promotions.adminUpdate(id, dto);
  }
}

/** Passenger "Referir a un amigo". */
@Controller('api/v1/payments/referrals')
@Roles('CLIENT')
export class ReferralsController {
  constructor(private readonly referrals: ReferralsService) {}

  /** {code, rewards {referrer, referred}, invitedCount, rewardedCount, earned, usedCode, canUseCode} */
  @Get('me')
  mine(@CurrentUser() user: AuthUser) {
    return this.referrals.mine(user.userId);
  }

  /** A new passenger enters a friend's code (before the first completed trip). */
  @Post('redeem')
  @HttpCode(HttpStatus.OK)
  redeem(
    @CurrentUser() user: AuthUser,
    @Body() dto: RedeemReferralDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.referrals.redeem(user.userId, dto.code, authorization);
  }
}

/** Panel → Promociones → Referidos (through admin-bff). */
@Controller('api/v1/admin/referrals')
@Roles('ADMIN', 'SUPER_ADMIN')
export class AdminReferralsController {
  constructor(private readonly referrals: ReferralsService) {}

  @Get()
  list() {
    return this.referrals.adminList();
  }
}
