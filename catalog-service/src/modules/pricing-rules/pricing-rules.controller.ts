import { Controller, Get, Post, Patch, Body, Param, Query, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { PricingRulesService } from './pricing-rules.service';
import { Roles } from '../../common/decorators/roles.decorator';
import { CreatePricingRuleDto, UpdatePricingRuleDto } from './dto/create-pricing-rule.dto';

@ApiTags('AdminPricing')
@ApiBearerAuth()
@Roles('ADMIN', 'SUPER_ADMIN')
@Controller('api/v1/admin/pricing-rules')
export class PricingRulesController {
  constructor(private readonly pricingRulesService: PricingRulesService) {}

  @Get()
  @ApiOperation({ summary: 'Listar reglas de precios' })
  async list(
    @Query('page') page?: number,
    @Query('per_page') perPage?: number,
    @Query('status') status?: string,
    @Query('category_id') categoryId?: string,
    @Query('mode') mode?: string,
    @Query('route_id') routeId?: string,
  ) {
    return this.pricingRulesService.list({ page, perPage, status, categoryId, mode, routeId });
  }

  @Post()
  @ApiOperation({ summary: 'Crear regla de precios (nueva versión)' })
  async create(@Body() dto: CreatePricingRuleDto) {
    return this.pricingRulesService.create(dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Detalle de regla de precios' })
  async getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.pricingRulesService.getById(id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Actualizar regla (crea nueva versión, la anterior pasa a HISTORICAL)' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePricingRuleDto,
  ) {
    return this.pricingRulesService.update(id, dto);
  }
}
