import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as ExcelJS from 'exceljs';
import * as fs from 'fs';
import * as path from 'path';
import { v4 as uuid } from 'uuid';
import { AdminReportsService } from '../reports/reports.service';

export interface ExportResult {
  downloadUrl: string;
  expiresAt: string;
  fileName: string;
}

@Injectable()
export class ExportsService {
  private readonly logger = new Logger(ExportsService.name);
  private readonly useLocalStorage: boolean;
  private readonly localStoragePath: string;

  constructor(
    private readonly config: ConfigService,
    private readonly reportsService: AdminReportsService,
  ) {
    this.useLocalStorage = this.config.get<boolean>(
      'USE_LOCAL_STORAGE',
      true,
    );
    this.localStoragePath = this.config.get<string>(
      'LOCAL_STORAGE_PATH',
      './exports',
    );

    // Ensure directory exists
    if (this.useLocalStorage && !fs.existsSync(this.localStoragePath)) {
      fs.mkdirSync(this.localStoragePath, { recursive: true });
    }
  }

  async generateRevenueExport(
    from: string,
    to: string,
    format: string = 'xlsx',
    groupBy?: string,
  ): Promise<ExportResult> {
    const revenue = await this.reportsService.getRevenueReport(
      from,
      to,
      groupBy,
    );

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Revenue Report');

    // Header
    sheet.columns = [
      { header: 'Period', key: 'period', width: 20 },
      { header: 'Total (USD)', key: 'total', width: 15 },
      { header: 'Currency', key: 'currency', width: 10 },
    ];

    sheet.addRow({
      period: revenue.period ?? `${from} to ${to}`,
      total: revenue.total,
      currency: revenue.currency ?? 'USD',
    });

    // Add breakdown if present
    if (revenue.breakdown?.length) {
      sheet.addRow({});
      sheet.addRow({ period: 'Breakdown', total: '', currency: '' });

      for (const item of revenue.breakdown) {
        sheet.addRow({
          period: item.label,
          total: item.amount,
          currency: 'USD',
        });
      }
    }

    // Style header
    sheet.getRow(1).font = { bold: true };

    const fileName = `revenue_${from}_${to}_${uuid().slice(0, 8)}.${format}`;
    const filePath = path.join(this.localStoragePath, fileName);

    if (format === 'csv') {
      await workbook.csv.writeFile(filePath);
    } else {
      await workbook.xlsx.writeFile(filePath);
    }

    const expiresAt = new Date(Date.now() + 3600_000).toISOString();

    this.logger.log(`Export generated: ${fileName}`);

    return {
      downloadUrl: this.useLocalStorage
        ? `/admin/exports/download/${fileName}`
        : `https://s3.amazonaws.com/ruky-exports/${fileName}`,
      expiresAt,
      fileName,
    };
  }
}
