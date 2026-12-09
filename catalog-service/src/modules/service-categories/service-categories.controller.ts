import { Controller, Get, Post, Put, Body, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { ServiceCategoriesService } from './service-categories.service';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';

@ApiTags('Categories')
@Controller('api/v1/service-categories')
export class ServiceCategoriesPublicController {
  constructor(private readonly svc: ServiceCategoriesService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Listar categorías de servicio activas' })
  async list() {
    return this.svc.listPublic();
  }
}

@ApiTags('AdminConfig')
@ApiBearerAuth()
@Roles('ADMIN', 'SUPER_ADMIN')
@Controller('api/v1/admin/service-categories')
export class ServiceCategoriesAdminController {
  constructor(private readonly svc: ServiceCategoriesService) {}

  @Get()
  @ApiOperation({ summary: 'Listar todas las categorías' })
  async list() { return this.svc.listAll(); }

  @Post()
  @ApiOperation({ summary: 'Crear categoría' })
  async create(@Body() body: { name: string; description?: string; icon?: string }) {
    return this.svc.create(body);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Actualizar categoría' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { name?: string; description?: string; icon?: string; active?: boolean },
  ) {
    return this.svc.update(id, body);
  }
}
