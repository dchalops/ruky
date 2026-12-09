import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Roles } from '../../common/decorators/roles.decorator';
import { ServiceProxy } from '../../common/proxy/service-proxy';
import { BookingsService } from '../bookings/bookings.service';
import { ListBookingsQueryDto } from '../bookings/dto/bookings.dto';

const token = (req: any): string => (req.headers.authorization ?? '').replace('Bearer ', '');

/**
 * Driver management for admin-web.
 * - Profiles, documents and KYC live in user-service (`/api/v1/users/drivers/*`),
 *   which enforces the RBAC matrix itself (reviews = SUPER_ADMIN).
 * - Account status (ACTIVE/SUSPENDED) lives in auth-service; user-service
 *   learns about it from the `user.status_changed` event.
 * - Trips are the driver's bookings in booking-service.
 */
@Controller('api/v1/admin/drivers')
@Roles('ADMIN', 'SUPER_ADMIN')
export class DriversController {
  private readonly users: ServiceProxy;
  private readonly auth: ServiceProxy;

  constructor(config: ConfigService, private readonly bookings: BookingsService) {
    this.users = new ServiceProxy('user', config.getOrThrow<string>('USER_SERVICE_URL'));
    this.auth = new ServiceProxy('auth', config.getOrThrow<string>('AUTH_SERVICE_URL'));
  }

  @Get()
  list(@Query() query: Record<string, unknown>, @Req() req: any) {
    return this.users.forward({
      method: 'GET',
      path: '/api/v1/users/drivers',
      query,
      authorization: req.headers.authorization,
    });
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.users.forward({
      method: 'GET',
      path: `/api/v1/users/drivers/${id}`,
      authorization: req.headers.authorization,
    });
  }

  @Get(':id/documents')
  documents(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.users.forward({
      method: 'GET',
      path: `/api/v1/users/drivers/${id}/documents`,
      authorization: req.headers.authorization,
    });
  }

  @Post(':id/documents/:docId/review')
  @Roles('SUPER_ADMIN')
  reviewDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @Body() body: unknown,
    @Req() req: any,
  ) {
    return this.users.forward({
      method: 'POST',
      path: `/api/v1/users/drivers/${id}/documents/${docId}/review`,
      body,
      authorization: req.headers.authorization,
    });
  }

  @Get(':id/kyc')
  kyc(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.users.forward({
      method: 'GET',
      path: `/api/v1/users/drivers/${id}/kyc`,
      authorization: req.headers.authorization,
    });
  }

  @Post(':id/kyc/review')
  @Roles('SUPER_ADMIN')
  reviewKyc(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.users.forward({
      method: 'POST',
      path: `/api/v1/users/drivers/${id}/kyc/review`,
      body,
      authorization: req.headers.authorization,
    });
  }

  /** Suspend / reactivate: account status is owned by auth-service. */
  @Patch(':id/status')
  @Roles('SUPER_ADMIN')
  updateStatus(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.auth.forward({
      method: 'PATCH',
      path: `/api/v1/admin/users/${id}/status`,
      body,
      authorization: req.headers.authorization,
    });
  }

  @Get(':id/trips')
  trips(@Param('id', ParseUUIDPipe) id: string, @Query() query: ListBookingsQueryDto, @Req() req: any) {
    return this.bookings.list({ ...query, driverId: id }, token(req));
  }

  /**
   * Monthly subscription + access block (owned by user-service).
   * SUPPORT may read the state; only ADMIN/SUPER_ADMIN record payments or block.
   * Bodies are forwarded as-is: user-service validates them and answers RFC7807.
   */
  @Get(':id/subscription')
  @Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT')
  subscription(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.users.forward({
      method: 'GET',
      path: `/api/v1/users/drivers/${id}/subscription`,
      authorization: req.headers.authorization,
    });
  }

  @Post(':id/subscription/payments')
  @Roles('ADMIN', 'SUPER_ADMIN')
  recordSubscriptionPayment(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.users.forward({
      method: 'POST',
      path: `/api/v1/users/drivers/${id}/subscription/payments`,
      body,
      authorization: req.headers.authorization,
    });
  }

  @Put(':id/block')
  @Roles('ADMIN', 'SUPER_ADMIN')
  block(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.users.forward({
      method: 'PUT',
      path: `/api/v1/users/drivers/${id}/block`,
      body,
      authorization: req.headers.authorization,
    });
  }

  @Delete(':id/block')
  @Roles('ADMIN', 'SUPER_ADMIN')
  unblock(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.users.forward({
      method: 'DELETE',
      path: `/api/v1/users/drivers/${id}/block`,
      authorization: req.headers.authorization,
    });
  }

  /** Billing mode: SUBSCRIPTION | COMMISSION | null (global default). */
  @Put(':id/billing-mode')
  @Roles('ADMIN', 'SUPER_ADMIN')
  billingMode(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.users.forward({
      method: 'PUT',
      path: `/api/v1/users/drivers/${id}/billing-mode`,
      body,
      authorization: req.headers.authorization,
    });
  }
}

/** Trips (bookings) served by a vehicle; vehicle CRUD itself goes through the gateway to catalog. */
@Controller('api/v1/admin/vehicles')
@Roles('ADMIN', 'SUPER_ADMIN')
export class VehicleTripsController {
  constructor(private readonly bookings: BookingsService) {}

  @Get(':id/trips')
  trips(@Param('id', ParseUUIDPipe) id: string, @Query() query: ListBookingsQueryDto, @Req() req: any) {
    return this.bookings.list({ ...query, vehicleId: id }, token(req));
  }
}
