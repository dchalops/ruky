import { Controller, Get, Post, Put, Delete, Body, Param, HttpCode, HttpStatus, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { SurgeZonesService } from './surge-zones.service';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('AdminPricing')
@ApiBearerAuth()
@Roles('ADMIN', 'SUPER_ADMIN')
@Controller('api/v1/admin/surge-zones')
export class SurgeZonesController {
  constructor(private readonly svc: SurgeZonesService) {}

  @Get()
  @ApiOperation({ summary: 'Listar zonas de surge' })
  async list() { return this.svc.list(); }

  @Post()
  @ApiOperation({ summary: 'Crear zona de surge' })
  async create(@Body() body: { name: string; multiplier: number; startTime: string; endTime: string; daysOfWeek: string[]; geometry: Record<string, unknown> }) {
    return this.svc.create(body as never);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalle de zona de surge' })
  async getById(@Param('id', ParseUUIDPipe) id: string) { return this.svc.getById(id); }

  @Put(':id')
  @ApiOperation({ summary: 'Actualizar zona de surge' })
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: Record<string, unknown>) {
    return this.svc.update(id, body as never);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar zona de surge' })
  async delete(@Param('id', ParseUUIDPipe) id: string) { await this.svc.delete(id); }
}
