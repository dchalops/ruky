import { Module } from '@nestjs/common';
import { AdminReportsModule } from '../reports/reports.module';
import { ExportsService } from './exports.service';
import { ExportsController } from './exports.controller';
import { ReportExportsController } from './report-exports.controller';

@Module({
  imports: [AdminReportsModule],
  controllers: [ExportsController, ReportExportsController],
  providers: [ExportsService],
})
export class ExportsModule {}
