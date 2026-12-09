import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { InternalService } from './internal.service';
import { Public } from '../../common/decorators/public.decorator';
import {
  AvailableVehicleQueryDto,
  DateQueryDto,
  HolidayCheckQueryDto,
  PrivatePricingRuleQueryDto,
  SurgeZonesQueryDto,
} from './dto/internal.dto';

/**
 * Service-to-service, read-only lookups (pricing-service, matching-service).
 *
 * Auth model: no user token — the Go clients call catalog directly on the
 * internal network. `/api/v1/internal/*` is deliberately NOT routed by Kong,
 * so these endpoints are unreachable from outside the cluster. Never add
 * mutations here.
 */
@ApiTags('Internal')
@Public()
@Controller('api/v1/internal')
export class InternalController {
  constructor(private readonly svc: InternalService) {}

  @Get('routes/:routeId/pricing-rule')
  @ApiOperation({ summary: 'Regla de tarifa compartida vigente para una ruta (ruta → categoría → global)' })
  async sharedPricingRule(
    @Param('routeId', ParseUUIDPipe) routeId: string,
    @Query() q: DateQueryDto,
  ) {
    return this.svc.getSharedPricingRule(routeId, q.date);
  }

  @Get('pricing-rules/private')
  @ApiOperation({ summary: 'Regla de tarifa privada vigente para una categoría' })
  async privatePricingRule(@Query() q: PrivatePricingRuleQueryDto) {
    return this.svc.getPrivatePricingRule(q.categoryId, q.date);
  }

  @Get('system-parameters/:key')
  @ApiOperation({ summary: 'Valor de un parámetro del sistema (p. ej. DISPATCH_SEARCH_WINDOW_MINUTES)' })
  async systemParameter(@Param('key') key: string) {
    return this.svc.getSystemParameter(key);
  }

  @Get('holidays/check')
  @ApiOperation({ summary: '¿La fecha es feriado?' })
  async checkHoliday(@Query() q: HolidayCheckQueryDto) {
    return this.svc.checkHoliday(q.date, q.country);
  }

  @Get('zones/operating')
  @ApiOperation({ summary: 'Zonas operativas activas (GeoJSON)' })
  async operatingZones() {
    return this.svc.listOperatingZones();
  }

  @Get('zones/surge')
  @ApiOperation({ summary: 'Zonas de surge vigentes en un instante (GeoJSON)' })
  async surgeZones(@Query() q: SurgeZonesQueryDto) {
    return this.svc.listActiveSurgeZones(q.at);
  }

  @Get('vehicles/available')
  @ApiOperation({ summary: 'Vehículo + conductor disponible para un horario y fecha' })
  async availableVehicle(@Query() q: AvailableVehicleQueryDto) {
    return this.svc.findAvailableVehicle(q);
  }

  // Registered after vehicles/available so it does not capture that path.
  @Get('vehicles/:id')
  @ApiOperation({ summary: 'Datos públicos de un vehículo (placa, modelo, color, foto) para mostrar la unidad al pasajero' })
  async vehicle(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.getVehicle(id);
  }
}
