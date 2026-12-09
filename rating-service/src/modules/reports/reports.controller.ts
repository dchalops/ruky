import {
  Controller,
  Post,
  Get,
  Patch,
  Param,
  Body,
  Query,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { ReportsService } from './reports.service';
import {
  CountReportsQueryDto,
  CreateReportDto,
  ListReportsQueryDto,
  UpdateReportDto,
} from './dto/report.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles, ADMIN_ROLES } from '../../common/decorators/roles.decorator';

/** Read-only aggregate: staff + service tokens. SERVICE is never accepted on mutations. */
const REPORT_COUNT_ROLES = ['ADMIN', 'SUPER_ADMIN', 'SUPPORT', 'SERVICE'] as const;

@Controller()
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Post('api/v1/reports')
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateReportDto,
  ) {
    return this.reportsService.create(userId, dto);
  }

  /**
   * Aggregate count for the admin dashboard KPI. Read-only, so besides staff
   * it accepts admin-bff's short-lived service token (role SERVICE).
   */
  @Get('admin/reports/count')
  @Roles(...REPORT_COUNT_ROLES)
  async count(@Query() query: CountReportsQueryDto) {
    const count = await this.reportsService.countByStatus(query.status);
    return { count };
  }

  @Get('admin/reports')
  @Roles(...ADMIN_ROLES)
  async getOpenReports(@Query() query: ListReportsQueryDto) {
    const filtered = query.reportedUserId || query.status || query.page || query.limit;
    return filtered ? this.reportsService.listReports(query) : this.reportsService.getOpenReports();
  }

  @Get('admin/reports/:id')
  @Roles(...ADMIN_ROLES)
  async getReport(@Param('id') id: string) {
    return this.reportsService.getReport(id);
  }

  @Patch('admin/reports/:id')
  @Roles(...ADMIN_ROLES)
  async update(@Param('id') id: string, @Body() dto: UpdateReportDto) {
    return this.reportsService.update(id, dto);
  }
}
