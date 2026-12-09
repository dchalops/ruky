import { Controller, Get, Post, Delete, Body, Param, Query, HttpCode, HttpStatus, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { HolidaysService } from './holidays.service';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('AdminConfig')
@ApiBearerAuth()
@Roles('ADMIN', 'SUPER_ADMIN')
@Controller('api/v1/admin/holidays')
export class HolidaysController {
  constructor(private readonly svc: HolidaysService) {}

  @Get()
  @ApiOperation({ summary: 'Listar feriados' })
  async list(@Query('year') year?: number) { return this.svc.list(year); }

  @Post()
  @ApiOperation({ summary: 'Crear feriado' })
  async create(@Body() body: { name: string; date: string; recurring?: boolean }) {
    return this.svc.create(body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar feriado' })
  async delete(@Param('id', ParseUUIDPipe) id: string) { await this.svc.delete(id); }
}
