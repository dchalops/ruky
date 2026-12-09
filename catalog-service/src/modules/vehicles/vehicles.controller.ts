import { Controller, Get, Post, Put, Delete, Body, Param, Query, HttpCode, HttpStatus, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { VehiclesService } from './vehicles.service';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';
import { CreateVehicleDto } from './dto/create-vehicle.dto';

/** Read-only vehicle lookups for drivers, staff and services (Kong routes /api/v1/vehicles here). */
@ApiTags('Vehicles')
@ApiBearerAuth()
@Controller('api/v1/vehicles')
export class VehiclesReadController {
  constructor(private readonly vehiclesService: VehiclesService) {}

  @Get('me')
  @Roles('DRIVER')
  @ApiOperation({ summary: 'Vehículo asignado al conductor autenticado' })
  async me(@CurrentUser() user: JwtPayload) {
    return this.vehiclesService.getByDriver(user.sub);
  }

  @Post('me')
  @Roles('DRIVER')
  @ApiOperation({ summary: 'El conductor registra su vehículo (queda por revisar hasta que el panel lo active)' })
  async registerMine(@CurrentUser() user: JwtPayload, @Body() dto: CreateVehicleDto) {
    return this.vehiclesService.registerOwn(user.sub, dto);
  }

  @Get('by-driver/:driverId')
  @Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT', 'SERVICE')
  @ApiOperation({ summary: 'Vehículo asignado a un conductor (staff / servicios)' })
  async byDriver(@Param('driverId', ParseUUIDPipe) driverId: string) {
    return this.vehiclesService.getByDriver(driverId);
  }
}

@ApiTags('AdminVehicles')
@ApiBearerAuth()
@Roles('ADMIN', 'SUPER_ADMIN')
@Controller('api/v1/admin/vehicles')
export class VehiclesController {
  constructor(private readonly vehiclesService: VehiclesService) {}

  @Get()
  @ApiOperation({ summary: 'Listar vehículos' })
  async list(
    @Query('page') page?: number,
    @Query('per_page') perPage?: number,
    @Query('status') status?: string,
    @Query('driver_id') driverId?: string,
  ) {
    return this.vehiclesService.list({ page, perPage, status, driverId });
  }

  @Post()
  @ApiOperation({ summary: 'Registrar vehículo' })
  async create(@Body() dto: CreateVehicleDto) {
    return this.vehiclesService.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalle de vehículo' })
  async getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.vehiclesService.getById(id);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Actualizar vehículo' })
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: Partial<CreateVehicleDto>) {
    return this.vehiclesService.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar vehículo' })
  async delete(@Param('id', ParseUUIDPipe) id: string) {
    await this.vehiclesService.delete(id);
  }
}
