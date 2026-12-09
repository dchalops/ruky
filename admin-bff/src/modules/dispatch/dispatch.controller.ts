import { Controller, Get, Param, Query } from '@nestjs/common';
import { DispatchService } from './dispatch.service';
import { Roles } from '../../common/decorators/roles.decorator';

@Controller('api/v1/admin/dispatch')
@Roles('ADMIN', 'SUPER_ADMIN')
export class DispatchController {
  constructor(private readonly dispatchService: DispatchService) {}

  @Get('metrics')
  async getMetrics() {
    return this.dispatchService.getMetrics();
  }

  @Get('requests')
  async getRequests(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
  ) {
    return this.dispatchService.getRequests({
      page: page ? parseInt(page, 10) : undefined,
      limit: limit ? parseInt(limit, 10) : undefined,
      status,
    });
  }

  @Get('requests/:id')
  async getRequest(@Param('id') id: string) {
    return this.dispatchService.getRequestById(id);
  }
}
