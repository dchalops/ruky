import { Controller, Get, Post, Put, Delete, Patch, Body, Param, HttpCode, HttpStatus, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { OperatingZonesService } from './operating-zones.service';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('Zones')
@Controller('api/v1/operating-zones')
export class OperatingZonesPublicController {
  constructor(private readonly svc: OperatingZonesService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Listar zonas operativas activas' })
  async list() { return this.svc.listPublic(); }
}

@ApiTags('AdminConfig')
@ApiBearerAuth()
@Roles('ADMIN', 'SUPER_ADMIN')
@Controller('api/v1/admin/operating-zones')
export class OperatingZonesAdminController {
  constructor(private readonly svc: OperatingZonesService) {}

  @Get()
  @ApiOperation({ summary: 'Listar todas las zonas operativas' })
  async list() { return this.svc.listAll(); }

  @Post()
  @ApiOperation({ summary: 'Crear zona operativa' })
  async create(@Body() body: { name: string; description?: string; geometry: Record<string, unknown> }) {
    return this.svc.create(body);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalle de zona operativa' })
  async getById(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getById(id); }

  @Put(':id')
  @ApiOperation({ summary: 'Actualizar zona operativa' })
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: { name?: string; description?: string; geometry?: Record<string, unknown> }) {
    return this.svc.update(id, body);
  }

  @Patch(':id/activate')
  @ApiOperation({ summary: 'Activar zona (desactiva las demás)' })
  async activate(@Param('id', ParseUUIDPipe) id: string) { return this.svc.activate(id); }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar zona operativa' })
  async delete(@Param('id', ParseUUIDPipe) id: string) { await this.svc.delete(id); }
}
