import { Controller, Get, Post, Put, Delete, Body, Param, Query, HttpCode, HttpStatus, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { SchedulesService } from './schedules.service';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CreateScheduleDto, BulkCreateScheduleDto, CreateScheduleExceptionDto, ListRouteSchedulesQueryDto } from './dto/create-schedule.dto';

@ApiTags('Schedules')
@Controller('api/v1/routes/:routeId')
export class SchedulesPublicController {
  constructor(private readonly schedulesService: SchedulesService) {}

  @Get('schedules')
  @Public()
  @ApiOperation({ summary: 'Listar horarios activos de una ruta (opcional: solo los que operan en `date`)' })
  async listSchedules(
    @Param('routeId', ParseUUIDPipe) routeId: string,
    @Query() query: ListRouteSchedulesQueryDto,
  ) {
    return this.schedulesService.listPublic(routeId, query.date);
  }

  @Get('availability')
  @Public()
  @ApiOperation({ summary: 'Consultar disponibilidad de una ruta' })
  async availability(
    @Param('routeId', ParseUUIDPipe) routeId: string,
    @Query('date') date: string,
    @Query('time') time?: string,
  ) {
    return this.schedulesService.getAvailability(routeId, date, time);
  }
}

@ApiTags('Schedules')
@Controller('api/v1/schedules')
export class SchedulesLookupController {
  constructor(private readonly schedulesService: SchedulesService) {}

  @Get(':id')
  @Public()
  @ApiOperation({ summary: 'Detalle de un horario' })
  async getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.schedulesService.getPublicById(id);
  }
}

@ApiTags('AdminRoutes')
@ApiBearerAuth()
@Roles('ADMIN', 'SUPER_ADMIN')
@Controller('api/v1/admin')
export class SchedulesAdminController {
  constructor(private readonly schedulesService: SchedulesService) {}

  @Get('routes/:routeId/schedules')
  @ApiOperation({ summary: 'Listar horarios de una ruta (admin)' })
  async listSchedules(@Param('routeId', ParseUUIDPipe) routeId: string) {
    return this.schedulesService.listByRoute(routeId);
  }

  @Post('routes/:routeId/schedules')
  @ApiOperation({ summary: 'Crear horario' })
  async create(
    @Param('routeId', ParseUUIDPipe) routeId: string,
    @Body() dto: CreateScheduleDto,
  ) {
    return this.schedulesService.create(routeId, dto);
  }

  @Post('routes/:routeId/schedules/bulk')
  @ApiOperation({ summary: 'Crear horarios en lote' })
  async bulkCreate(
    @Param('routeId', ParseUUIDPipe) routeId: string,
    @Body() dto: BulkCreateScheduleDto,
  ) {
    return this.schedulesService.bulkCreate(routeId, dto);
  }

  @Put('schedules/:id')
  @ApiOperation({ summary: 'Actualizar horario' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: Partial<CreateScheduleDto>,
  ) {
    return this.schedulesService.update(id, dto);
  }

  @Delete('schedules/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar horario' })
  async delete(@Param('id', ParseUUIDPipe) id: string) {
    await this.schedulesService.delete(id);
  }

  @Post('schedules/:id/exceptions')
  @ApiOperation({ summary: 'Cancelar horario para una fecha específica' })
  async addException(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateScheduleExceptionDto,
  ) {
    return this.schedulesService.addException(id, dto);
  }
}
