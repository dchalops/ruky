import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Injectable,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  ForbiddenException,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Type } from 'class-transformer';
import { IsIn, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { randomUUID, timingSafeEqual } from 'crypto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { EarningsModule } from './earnings.module';
import { EarningsService } from './earnings.service';

const round2 = (n: number) => Math.round(n * 100) / 100;

export class CommissionPaymentDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(10_000)
  amount!: number;

  @IsIn(['CASH', 'TRANSFER'])
  method!: 'CASH' | 'TRANSFER';

  @IsOptional()
  @IsString()
  @MaxLength(80)
  reference?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

/**
 * Commission owed by drivers (cash / transfer-to-driver private rides and
 * routes): every cash trip leaves the driver's ledger at −commission. The
 * debt is max(0, −(available + pending)). A COMMISSION_PAYMENT ledger row
 * (+amount, not an earning) records what the driver paid Ruky.
 */
@Injectable()
export class CommissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly earnings: EarningsService,
  ) {}

  async debtOf(driverId: string): Promise<number> {
    const b = await this.earnings.getBalance(driverId);
    return round2(Math.max(0, -(b.available + b.pending)));
  }

  /** Drivers that owe commission, largest debt first. */
  async debtors() {
    const rows = await this.prisma.$queryRaw<
      Array<{ driver_id: string; debt: number; last_cash_at: Date | null; cash_trips: bigint }>
    >`
      SELECT b.driver_id::text AS driver_id,
             -(b.available + b.pending)::float8 AS debt,
             (SELECT MAX(e.earned_at) FROM driver_earnings e
               WHERE e.driver_id = b.driver_id AND e.type = 'CASH_COLLECTED') AS last_cash_at,
             (SELECT COUNT(*) FROM driver_earnings e
               WHERE e.driver_id = b.driver_id AND e.type = 'CASH_COLLECTED') AS cash_trips
      FROM driver_balances b
      WHERE b.available + b.pending < 0
      ORDER BY debt DESC
      LIMIT 500`;
    return rows.map((r) => ({
      driverId: r.driver_id,
      debt: round2(Number(r.debt)),
      lastCashTripAt: r.last_cash_at?.toISOString() ?? null,
      cashTrips: Number(r.cash_trips),
    }));
  }

  /** Debt, recent commissions charged and payments received. */
  async detail(driverId: string) {
    const [debt, charges, payments] = await Promise.all([
      this.debtOf(driverId),
      this.prisma.driverEarning.findMany({
        where: { driverId, type: { in: ['TRIP', 'PRIVATE_RIDE'] }, platformAmount: { gt: 0 } },
        orderBy: { earnedAt: 'desc' },
        take: 50,
      }),
      this.prisma.commissionPayment.findMany({ where: { driverId }, orderBy: { createdAt: 'desc' }, take: 50 }),
    ]);
    return {
      driverId,
      debt,
      charges: charges.map((c) => ({
        id: c.id,
        type: c.type,
        fare: Number(c.grossAmount),
        commission: Number(c.platformAmount),
        earnedAt: c.earnedAt.toISOString(),
      })),
      payments: payments.map((p) => ({
        id: p.id,
        amount: Number(p.amount),
        method: p.method,
        reference: p.reference,
        note: p.note,
        recordedBy: p.recordedBy,
        createdAt: p.createdAt.toISOString(),
      })),
    };
  }

  async recordPayment(driverId: string, dto: CommissionPaymentDto, staffId: string | null) {
    const id = randomUUID();
    await this.prisma.commissionPayment.create({
      data: {
        id,
        driverId,
        amount: round2(dto.amount),
        method: dto.method,
        reference: dto.reference?.trim() || null,
        note: dto.note?.trim() || null,
        recordedBy: staffId,
      },
    });
    await this.earnings.record({
      driverId,
      sourceId: id,
      type: 'COMMISSION_PAYMENT',
      grossAmount: round2(dto.amount),
      driverAmount: round2(dto.amount),
      platformAmount: 0,
      currency: 'USD',
    });
    return this.detail(driverId);
  }
}

/** Panel → Comisiones (through admin-bff's gateway, same path). */
@Controller('api/v1/admin/commissions')
@Roles('ADMIN', 'SUPER_ADMIN')
export class CommissionsAdminController {
  constructor(private readonly commissions: CommissionsService) {}

  @Get()
  async list() {
    return { data: await this.commissions.debtors() };
  }

  @Get(':driverId')
  detail(@Param('driverId', new ParseUUIDPipe()) driverId: string) {
    return this.commissions.detail(driverId);
  }

  @Post(':driverId/payments')
  @HttpCode(HttpStatus.CREATED)
  pay(
    @Param('driverId', new ParseUUIDPipe()) driverId: string,
    @Body() dto: CommissionPaymentDto,
    @CurrentUser('userId') staffId: string,
  ) {
    return this.commissions.recordPayment(driverId, dto, staffId ?? null);
  }
}

/** user-service: block drivers whose debt is over the limit (x-internal-api-key). */
@Controller('api/v1/internal/drivers')
export class CommissionsInternalController {
  constructor(
    private readonly commissions: CommissionsService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Get(':id/commission-debt')
  async debt(@Param('id', new ParseUUIDPipe()) driverId: string, @Headers('x-internal-api-key') key?: string) {
    const expected = this.config.get<string>('INTERNAL_API_KEY') || '';
    const a = Buffer.from(key ?? '');
    const b = Buffer.from(expected);
    if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new ForbiddenException('Clave interna inválida');
    }
    return { driverId, debt: await this.commissions.debtOf(driverId), currency: 'USD' };
  }
}

@Module({
  imports: [ConfigModule, EarningsModule],
  controllers: [CommissionsAdminController, CommissionsInternalController],
  providers: [CommissionsService, PrismaService],
  exports: [CommissionsService],
})
export class CommissionsModule {}

