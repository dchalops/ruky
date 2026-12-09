import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import { FastifyReply } from 'fastify';
import * as fs from 'fs';
import * as path from 'path';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { IsIn, IsOptional, IsString, Matches } from 'class-validator';
import { ExportsService } from './exports.service';

const LINK_TTL_SECONDS = 3600;

/** Body admin-web sends (its report filters). */
export class ReportExportDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to!: string;

  @IsOptional()
  @IsIn(['day', 'week', 'month'])
  groupBy?: string;

  @IsOptional()
  @IsIn(['csv', 'xlsx'])
  format?: string;

  @IsOptional()
  @IsString()
  reportType?: string;
}

/**
 * admin-web report export flow: POST /reports/export → poll
 * GET /reports/export/:id → window.open(downloadUrl). Exports are generated
 * synchronously, so the job is COMPLETED immediately. The download link is
 * opened in a new tab without the Bearer token, so it carries a short-lived
 * HMAC signature instead.
 */
@Controller('api/v1/admin/reports/export')
@Roles('ADMIN', 'SUPER_ADMIN')
export class ReportExportsController {
  private readonly storagePath: string;
  private readonly signingKey: string;

  constructor(
    private readonly exportsService: ExportsService,
    config: ConfigService,
  ) {
    this.storagePath = config.get<string>('LOCAL_STORAGE_PATH', './exports');
    this.signingKey = `report-export:${config.getOrThrow<string>('JWT_ACCESS_SECRET')}`;
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: ReportExportDto) {
    const result = await this.exportsService.generateRevenueExport(dto.from, dto.to, dto.format ?? 'xlsx', dto.groupBy);
    return this.job(result.fileName);
  }

  @Get(':id')
  status(@Param('id') id: string) {
    if (!fs.existsSync(this.filePath(id))) throw new NotFoundException('Exportación no encontrada o expirada');
    return this.job(path.basename(id));
  }

  @Public()
  @Get('download/:fileName')
  download(
    @Param('fileName') fileName: string,
    @Query('exp') exp: string,
    @Query('sig') sig: string,
    @Res() reply: FastifyReply,
  ) {
    const safeName = path.basename(fileName);
    if (!this.validSignature(safeName, exp, sig)) throw new ForbiddenException('Enlace inválido o expirado');
    const filePath = this.filePath(safeName);
    if (!fs.existsSync(filePath)) throw new NotFoundException('Exportación no encontrada o expirada');

    reply.header(
      'Content-Type',
      safeName.endsWith('.csv') ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    reply.header('Content-Disposition', `attachment; filename="${safeName}"`);
    return reply.send(fs.createReadStream(filePath));
  }

  private job(fileName: string) {
    const exp = Math.floor(Date.now() / 1000) + LINK_TTL_SECONDS;
    const sig = this.sign(fileName, exp);
    return {
      id: fileName,
      status: 'COMPLETED' as const,
      downloadUrl: `/api/v1/admin/reports/export/download/${encodeURIComponent(fileName)}?exp=${exp}&sig=${sig}`,
    };
  }

  private filePath(name: string) {
    return path.join(this.storagePath, path.basename(name));
  }

  private sign(fileName: string, exp: number) {
    return createHmac('sha256', this.signingKey).update(`${fileName}:${exp}`).digest('base64url');
  }

  private validSignature(fileName: string, exp: string, sig: string): boolean {
    const expNum = Number(exp);
    if (!sig || !Number.isInteger(expNum) || expNum < Math.floor(Date.now() / 1000)) return false;
    const expected = Buffer.from(this.sign(fileName, expNum));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}
