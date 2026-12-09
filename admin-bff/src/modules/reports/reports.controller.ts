import { Controller, Get, Query } from '@nestjs/common';
import { AdminReportsService } from './reports.service';
import { RevenueQueryDto } from './dto/report-query.dto';
import { Roles } from '../../common/decorators/roles.decorator';

@Controller('admin/reports')
@Roles('ADMIN', 'SUPER_ADMIN')
export class AdminReportsController {
  constructor(private readonly reportsService: AdminReportsService) {}

  @Get('revenue')
  async getRevenue(@Query() query: RevenueQueryDto) {
    return this.reportsService.getRevenueReport(
      query.from,
      query.to,
      query.groupBy,
    );
  }
}
