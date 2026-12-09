import {
  Controller, Get, Post, Put, Delete, Patch, Body, Param, Query,
  HttpCode, HttpStatus, ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { RoutesService } from './routes.service';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { CreateRouteDto } from './dto/create-route.dto';
import { UpdateRouteDto } from './dto/update-route.dto';
import { SearchRoutesDto } from './dto/search-routes.dto';
import { UpdatePolylineDto } from './dto/update-polyline.dto';
import { NearbyRoutesDto } from './dto/nearby-routes.dto';
import { TextSearchRoutesDto } from './dto/text-search-routes.dto';

// ─── Public endpoints ───────────────────────────────────────

@ApiTags('Routes')
@Controller('api/v1/routes')
export class RoutesPublicController {
  constructor(private readonly routesService: RoutesService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Listar/filtrar rutas activas (lat/lng sobre polyline, destino)' })
  async search(@Query() dto: SearchRoutesDto) {
    return this.routesService.search(dto);
  }

  // Static segments must be declared before ':id'
  @Get('nearby')
  @Public()
  @ApiOperation({ summary: 'Rutas activas cercanas a un punto (polyline o paradas), ordenadas por distancia' })
  async nearby(@Query() dto: NearbyRoutesDto) {
    return this.routesService.nearby(dto);
  }

  @Get('search')
  @Public()
  @ApiOperation({ summary: 'Búsqueda de texto libre en rutas activas (nombre, origen, destino, paradas)' })
  async textSearch(@Query() dto: TextSearchRoutesDto) {
    return this.routesService.textSearch(dto);
  }

  @Get(':id')
  @Public()
  @ApiOperation({ summary: 'Detalle de una ruta' })
  async getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.routesService.getById(id);
  }
}

// ─── Admin endpoints ────────────────────────────────────────

@ApiTags('AdminRoutes')
@ApiBearerAuth()
@Roles('ADMIN', 'SUPER_ADMIN')
@Controller('api/v1/admin/routes')
export class RoutesAdminController {
  constructor(private readonly routesService: RoutesService) {}

  @Get()
  @ApiOperation({ summary: 'Listar rutas (admin)' })
  async list(@Query() dto: SearchRoutesDto) {
    return this.routesService.search(dto);
  }

  @Post()
  @ApiOperation({ summary: 'Crear ruta' })
  async create(@Body() dto: CreateRouteDto) {
    return this.routesService.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalle de ruta (admin)' })
  async getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.routesService.getById(id);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Actualizar ruta' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRouteDto,
  ) {
    return this.routesService.update(id, dto);
  }

  @Patch(':id/polyline')
  @ApiOperation({ summary: 'Actualizar polyline de ruta' })
  async updatePolyline(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePolylineDto,
  ) {
    return this.routesService.updatePolyline(id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar ruta' })
  async delete(@Param('id', ParseUUIDPipe) id: string) {
    await this.routesService.delete(id);
  }
}
