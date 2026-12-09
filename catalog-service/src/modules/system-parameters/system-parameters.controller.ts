import { Controller, Get, Put, Patch, Body, Param } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { SystemParametersService } from './system-parameters.service';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('AdminConfig')
@ApiBearerAuth()
@Roles('ADMIN', 'SUPER_ADMIN')
@Controller('api/v1/admin/system-parameters')
export class SystemParametersController {
  constructor(private readonly svc: SystemParametersService) {}

  @Get()
  @ApiOperation({ summary: 'Listar parámetros del sistema' })
  async list() { return this.svc.list(); }

  @Get(':key')
  @ApiOperation({ summary: 'Obtener parámetro por clave' })
  async getByKey(@Param('key') key: string) { return this.svc.getByKey(key); }

  @Put(':key')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Actualizar parámetro del sistema (SUPER_ADMIN)' })
  async upsert(@Param('key') key: string, @Body() body: { value: string; description?: string }) {
    return this.svc.upsert(key, body);
  }

  /** The admin panel edits with PATCH {value}. */
  @Patch(':key')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Actualizar el valor de un parámetro (SUPER_ADMIN)' })
  async patch(@Param('key') key: string, @Body() body: { value: string; description?: string }) {
    return this.svc.upsert(key, body);
  }
}
