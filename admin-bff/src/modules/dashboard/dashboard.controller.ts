import { Controller, Get, Query } from '@nestjs/common';
import { DashboardService } from './dashboard.service';
import { Roles } from '../../common/decorators/roles.decorator';

@Controller('api/v1/admin/dashboard')
@Roles('ADMIN', 'SUPER_ADMIN')
export class DashboardController {
  constructor(
    private readonly dashboardService: DashboardService,
  ) {}

  @Get('kpis')
  async getKpis() {
    return this.dashboardService.getKpis();
  }

  @Get('live-map')
  async getLiveMap() {
    return this.dashboardService.getLiveMap();
  }

  @Get('drivers/locations')
  async getDriverLocations() {
    const drivers = await this.dashboardService.getLiveMap();
    return drivers.map((d: any) => ({
      driverId: d.driverId,
      driverName: d.driverName ?? 'Conductor',
      vehiclePlate: d.vehiclePlate ?? '',
      lat: d.lat,
      lng: d.lng,
      status: d.tripInstanceId ? 'ON_TRIP' : 'ONLINE',
      heading: d.heading ?? 0,
      speed: d.speed ?? 0,
      lastPingAt: d.lastPingAt ?? new Date().toISOString(),
    }));
  }

  @Get('alerts')
  async getAlerts() {
    return [];
  }

  @Get('bookings/recent')
  async getRecentBookings(@Query('limit') limit?: string) {
    return [];
  }

  @Get('dispatch-metrics')
  async getDispatchMetrics() {
    return this.dashboardService.getDispatchMetrics();
  }
}
