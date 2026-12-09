import { Controller, Get, NotFoundException, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { Roles } from '../../common/decorators/roles.decorator';
import { BookingsService } from './bookings.service';
import { ListBookingsQueryDto } from './dto/bookings.dto';

function extractToken(req: any): string {
  return (req.headers.authorization ?? '').replace('Bearer ', '');
}

@Controller('api/v1/admin/bookings')
@Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT')
export class BookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Get()
  list(@Query() query: ListBookingsQueryDto, @Req() req: any) {
    return this.bookingsService.list(query, extractToken(req));
  }

  @Get(':id')
  async getById(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    const booking = await this.bookingsService.getById(id, extractToken(req));
    if (!booking) throw new NotFoundException('Reserva no encontrada');
    return booking;
  }
}

@Controller('api/v1/admin/clients')
@Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT')
export class ClientBookingsController {
  constructor(private readonly bookingsService: BookingsService) {}

  @Get(':id/bookings')
  list(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ListBookingsQueryDto,
    @Req() req: any,
  ) {
    return this.bookingsService.list({ ...query, userId: id }, extractToken(req));
  }
}
