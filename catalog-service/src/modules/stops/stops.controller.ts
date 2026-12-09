import { Controller, Get, Post, Put, Delete, Body, Param, HttpCode, HttpStatus, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { StopsService } from './stops.service';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CreateStopDto } from './dto/create-stop.dto';
import { UpdateStopDto } from './dto/update-stop.dto';

@ApiTags('Stops')
@Controller('api/v1/routes/:routeId/stops')
export class StopsPublicController {
  constructor(private readonly stopsService: StopsService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Listar paradas de una ruta' })
  async list(@Param('routeId', ParseUUIDPipe) routeId: string) {
    return this.stopsService.listByRoute(routeId);
  }
}

@ApiTags('AdminRoutes')
@ApiBearerAuth()
@Roles('ADMIN', 'SUPER_ADMIN')
@Controller('api/v1/admin/routes/:routeId/stops')
export class StopsAdminController {
  constructor(private readonly stopsService: StopsService) {}

  @Post()
  @ApiOperation({ summary: 'Agregar parada a una ruta' })
  async create(
    @Param('routeId', ParseUUIDPipe) routeId: string,
    @Body() dto: CreateStopDto,
  ) {
    return this.stopsService.create(routeId, dto);
  }

  @Put(':stopId')
  @ApiOperation({ summary: 'Actualizar parada' })
  async update(
    @Param('routeId', ParseUUIDPipe) routeId: string,
    @Param('stopId', ParseUUIDPipe) stopId: string,
    @Body() dto: UpdateStopDto,
  ) {
    return this.stopsService.update(routeId, stopId, dto);
  }

  @Delete(':stopId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar parada' })
  async delete(
    @Param('routeId', ParseUUIDPipe) routeId: string,
    @Param('stopId', ParseUUIDPipe) stopId: string,
  ) {
    await this.stopsService.delete(routeId, stopId);
  }
}
