import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  HttpCode,
  HttpStatus,
  NotFoundException,
  ParseUUIDPipe,
} from '@nestjs/common';
import { PaymentsService } from './payments.service';
import { ChargeDto } from './dto/payment.dto';
import { PreAuthorizeDto, CaptureDto } from './dto/pre-authorize.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  AuthUser,
  SERVICE,
  STAFF_READ_ROLES,
  assertSelfOrStaff,
} from '../../common/auth/access';

/**
 * Money-moving endpoints are internal: only backend services (SERVICE JWT)
 * may call them. Passenger payments are driven by events (booking saga,
 * dispatch.completed); no app or admin UI calls these routes.
 */
@Controller('api/v1/payments')
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Post('charge')
  @Roles(SERVICE)
  @HttpCode(HttpStatus.CREATED)
  async charge(@Body() dto: ChargeDto) {
    return this.paymentsService.charge(dto);
  }

  // ── Phase 2: Pre-authorization + Capture for Private Ride ────────

  @Post('pre-authorize')
  @Roles(SERVICE)
  @HttpCode(HttpStatus.CREATED)
  async preAuthorize(@Body() dto: PreAuthorizeDto) {
    return this.paymentsService.preAuthorize(dto);
  }

  @Post(':id/capture')
  @Roles(SERVICE)
  @HttpCode(HttpStatus.OK)
  async capture(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CaptureDto) {
    return this.paymentsService.capture(id, dto);
  }

  @Post(':id/void')
  @Roles(SERVICE)
  @HttpCode(HttpStatus.OK)
  async voidAuthorization(@Param('id', ParseUUIDPipe) id: string) {
    return this.paymentsService.voidAuthorization(id);
  }

  // ── Phase 1 endpoints ────────────────────────────────────────────

  /** Staff/services, or the passenger who paid. */
  @Get('transactions/:id')
  async getTransaction(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    const tx = await this.paymentsService.getTransaction(id);
    if (!STAFF_READ_ROLES.includes(user?.role) && tx.userId !== user?.userId) {
      throw new NotFoundException('Transaction not found');
    }
    return tx;
  }

  /** Staff/services see every transaction; a passenger only their own. */
  @Get('bookings/:bookingId/transactions')
  async getTransactionsByBooking(
    @Param('bookingId', ParseUUIDPipe) bookingId: string,
    @CurrentUser() user: AuthUser,
  ) {
    const list = await this.paymentsService.getTransactionsByBooking(bookingId);
    return STAFF_READ_ROLES.includes(user?.role)
      ? list
      : list.filter((tx) => tx.userId === user?.userId);
  }

  /** Staff/services, or the driver themself. */
  @Get('drivers/:driverId/balance')
  async getDriverBalance(
    @Param('driverId', ParseUUIDPipe) driverId: string,
    @CurrentUser() user: AuthUser,
  ) {
    assertSelfOrStaff(user, driverId);
    return this.paymentsService.getDriverBalance(driverId);
  }
}
