import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import { ExportsService } from '../../src/modules/exports/exports.service';
import { AdminReportsService } from '../../src/modules/reports/reports.service';

describe('ExportsService', () => {
  let service: ExportsService;
  let reportsService: { getRevenueReport: jest.Mock };
  const exportDir = path.join(__dirname, '../../tmp-exports');

  beforeEach(async () => {
    reportsService = {
      getRevenueReport: jest.fn().mockResolvedValue({
        total: 1500.5,
        currency: 'USD',
        period: '2026-05-01/2026-05-10',
        breakdown: [
          { label: 'Day 1', amount: 150 },
          { label: 'Day 2', amount: 200 },
        ],
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ExportsService,
        { provide: AdminReportsService, useValue: reportsService },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string, def?: any) => {
              if (key === 'USE_LOCAL_STORAGE') return true;
              if (key === 'LOCAL_STORAGE_PATH') return exportDir;
              return def;
            },
          },
        },
      ],
    }).compile();

    service = module.get<ExportsService>(ExportsService);
  });

  afterEach(() => {
    // Cleanup export files
    if (fs.existsSync(exportDir)) {
      const files = fs.readdirSync(exportDir);
      for (const file of files) {
        fs.unlinkSync(path.join(exportDir, file));
      }
      fs.rmdirSync(exportDir);
    }
  });

  it('should generate XLSX export', async () => {
    const result = await service.generateRevenueExport(
      '2026-05-01',
      '2026-05-10',
      'xlsx',
    );

    expect(result.downloadUrl).toContain('.xlsx');
    expect(result.expiresAt).toBeDefined();
    expect(result.fileName).toContain('revenue_');

    // Verify file exists
    const filePath = path.join(exportDir, result.fileName);
    expect(fs.existsSync(filePath)).toBe(true);

    // Verify it's a valid XLSX (starts with PK zip header)
    const buffer = fs.readFileSync(filePath);
    expect(buffer[0]).toBe(0x50); // P
    expect(buffer[1]).toBe(0x4b); // K
  });

  it('should generate CSV export', async () => {
    const result = await service.generateRevenueExport(
      '2026-05-01',
      '2026-05-10',
      'csv',
    );

    expect(result.downloadUrl).toContain('.csv');

    const filePath = path.join(exportDir, result.fileName);
    expect(fs.existsSync(filePath)).toBe(true);

    const content = fs.readFileSync(filePath, 'utf-8');
    expect(content).toContain('Period');
    expect(content).toContain('Total');
  });
});
