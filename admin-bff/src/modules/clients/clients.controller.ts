import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Query, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Roles } from '../../common/decorators/roles.decorator';
import { ServiceProxy } from '../../common/proxy/service-proxy';
import { ClientsQueryDto, UpdateClientStatusDto } from './clients.dto';

interface AuthUser {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  email?: string | null;
  status: string;
  createdAt: string;
}

interface EmergencyContact {
  id: string;
  name: string;
  phone: string;
  relationship: string;
  isPrimary: boolean;
}

/** user-service staff view of a passenger (only the fields the panel adds). */
interface ClientProfile {
  bloodType?: string | null;
  birthday?: string | null;
  emergencyContacts?: EmergencyContact[];
}

interface RatingReport {
  id: string;
  fromUserId: string;
  category: string;
  description?: string;
  status: string;
  bookingId?: string | null;
  createdAt: string;
}

interface Paginated<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/** auth-service status → admin-web client status (ACTIVE | BLOCKED). */
const toClientStatus = (status: string) => (status === 'SUSPENDED' || status === 'DELETED' ? 'BLOCKED' : 'ACTIVE');

/**
 * Passenger management for admin-web. Identity and account status live in
 * auth-service (`/api/v1/admin/users`, role CLIENT); booking totals come from
 * booking-service. Client bookings are served by BookingsModule.
 */
@Controller('api/v1/admin/clients')
@Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT')
export class ClientsController {
  private readonly auth: ServiceProxy;
  private readonly booking: ServiceProxy;
  private readonly rating: ServiceProxy;
  private readonly users: ServiceProxy;

  constructor(config: ConfigService) {
    this.auth = new ServiceProxy('auth', config.getOrThrow<string>('AUTH_SERVICE_URL'));
    this.booking = new ServiceProxy('booking', config.getOrThrow<string>('BOOKING_SERVICE_URL'));
    this.rating = new ServiceProxy('rating', config.getOrThrow<string>('RATING_SERVICE_URL'));
    this.users = new ServiceProxy('user', config.getOrThrow<string>('USER_SERVICE_URL'));
  }

  @Get()
  async list(@Query() query: ClientsQueryDto, @Req() req: any) {
    const page = await this.auth.forward<Paginated<AuthUser>>({
      method: 'GET',
      path: '/api/v1/admin/users',
      query: {
        role: 'CLIENT',
        page: query.page,
        limit: query.limit,
        search: query.search,
        status: query.status === 'BLOCKED' ? 'SUSPENDED' : query.status,
      },
      authorization: req.headers.authorization,
    });
    const data = await Promise.all(page.data.map((u) => this.toClient(u, req.headers.authorization)));
    return { ...page, data };
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    const user = await this.auth.forward<AuthUser>({
      method: 'GET',
      path: `/api/v1/admin/users/${id}`,
      authorization: req.headers.authorization,
    });
    const [client, profile] = await Promise.all([
      this.toClient(user, req.headers.authorization),
      // Blood type + emergency contacts (user-service); best effort.
      this.users
        .forward<ClientProfile>({
          method: 'GET',
          path: `/api/v1/users/clients/${id}`,
          authorization: req.headers.authorization,
        })
        .catch(() => null),
    ]);
    return {
      ...client,
      bloodType: profile?.bloodType ?? null,
      birthday: profile?.birthday ?? null,
      emergencyContacts: profile?.emergencyContacts ?? [],
    };
  }

  /** Reports filed against this client (rating-service trust & safety). */
  @Get(':id/reports')
  async reports(@Param('id', ParseUUIDPipe) id: string, @Query() query: ClientsQueryDto, @Req() req: any) {
    const page = await this.rating.forward<Paginated<RatingReport>>({
      method: 'GET',
      path: '/admin/reports',
      query: { reportedUserId: id, page: query.page, limit: query.limit },
      authorization: req.headers.authorization,
    });
    return {
      ...page,
      data: page.data.map((r) => ({
        id: r.id,
        reason: r.description ? `${r.category}: ${r.description}` : r.category,
        reportedBy: r.fromUserId,
        status: r.status,
        bookingId: r.bookingId,
        createdAt: r.createdAt,
      })),
    };
  }

  /** Block / unblock. auth-service only lets SUPER_ADMIN change status. */
  @Patch(':id/status')
  @Roles('SUPER_ADMIN')
  updateStatus(@Param('id', ParseUUIDPipe) id: string, @Body() body: UpdateClientStatusDto, @Req() req: any) {
    return this.auth.forward({
      method: 'PATCH',
      path: `/api/v1/admin/users/${id}/status`,
      body: { status: body.status === 'BLOCKED' ? 'SUSPENDED' : 'ACTIVE' },
      authorization: req.headers.authorization,
    });
  }

  private async toClient(user: AuthUser, authorization?: string) {
    let totalBookings = 0;
    try {
      const res = await this.booking.forward<{ count: number }>({
        method: 'GET',
        path: '/api/v1/bookings/count',
        query: { userId: user.id },
        authorization,
      });
      totalBookings = res?.count ?? 0;
    } catch {
      // Best effort: the list must still render if booking-service is down.
    }
    return {
      id: user.id,
      firstName: user.firstName ?? '',
      lastName: user.lastName ?? '',
      phone: user.phone ?? '',
      email: user.email ?? undefined,
      status: toClientStatus(user.status),
      accountStatus: user.status,
      totalBookings,
      createdAt: user.createdAt,
    };
  }
}
