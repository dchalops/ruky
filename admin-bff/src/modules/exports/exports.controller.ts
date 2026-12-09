import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  Res,
  HttpCode,
  HttpStatus,
  NotFoundException,
} from '@nestjs/common';
import { FastifyReply } from 'fastify';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs';
import * as path from 'path';
import { ExportsService } from './exports.service';
import { ExportRequestDto } from '../reports/dto/report-query.dto';
import { Roles } from '../../common/decorators/roles.decorator';

@Controller('admin/exports')
@Roles('ADMIN', 'SUPER_ADMIN')
export class ExportsController {
  private readonly localStoragePath: string;

  constructor(
    private readonly exportsService: ExportsService,
    config: ConfigService,
  ) {
    this.localStoragePath = config.get<string>(
      'LOCAL_STORAGE_PATH',
      './exports',
    );
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async createExport(@Body() dto: ExportRequestDto) {
    return this.exportsService.generateRevenueExport(
      dto.from,
      dto.to,
      dto.format ?? 'xlsx',
      dto.groupBy,
    );
  }

  @Get('download/:fileName')
  async downloadFile(
    @Param('fileName') fileName: string,
    @Res() reply: FastifyReply,
  ) {
    // Sanitize filename
    const safeName = path.basename(fileName);
    const filePath = path.join(this.localStoragePath, safeName);

    if (!fs.existsSync(filePath)) {
      throw new NotFoundException('Export file not found or expired');
    }

    const stream = fs.createReadStream(filePath);
    const ext = path.extname(safeName).toLowerCase();
    const contentType =
      ext === '.csv'
        ? 'text/csv'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    reply.header('Content-Type', contentType);
    reply.header(
      'Content-Disposition',
      `attachment; filename="${safeName}"`,
    );
    reply.send(stream);
  }
}
