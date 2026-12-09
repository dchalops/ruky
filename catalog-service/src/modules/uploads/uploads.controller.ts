import {
  Controller,
  Post,
  Req,
  BadRequestException,
  Logger,
} from '@nestjs/common';
import { FastifyRequest } from 'fastify';
import { v4 as uuidv4 } from 'uuid';
import { Roles } from '../../common/decorators/roles.decorator';
import * as fs from 'fs';
import * as path from 'path';

const ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_SIZE = 5 * 1024 * 1024; // 5 MB
const UPLOAD_DIR = path.join(process.cwd(), 'uploads', 'vehicles');
// Promo videos (Publicidad): MP4 only, served at /uploads/ads/ (Range requests
// via @fastify/static, which the app's video player needs).
const VIDEO_MIMES = ['video/mp4'];
const MAX_VIDEO_SIZE = 15 * 1024 * 1024; // 15 MB (admin-bff body limit)
const VIDEO_DIR = path.join(process.cwd(), 'uploads', 'ads');

/** ISO base media (MP4): bytes 4..7 are "ftyp". */
function isMp4(buffer: Buffer): boolean {
  return buffer.length > 12 && buffer.toString('latin1', 4, 8) === 'ftyp';
}

@Controller('api/v1/admin/uploads')
export class UploadsController {
  private readonly logger = new Logger(UploadsController.name);

  constructor() {
    // Ensure upload directory exists
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    fs.mkdirSync(VIDEO_DIR, { recursive: true });
  }

  @Post()
  @Roles('ADMIN', 'SUPER_ADMIN')
  async upload(@Req() req: FastifyRequest): Promise<{ url: string }> {
    const file = await req.file();

    if (!file) {
      throw new BadRequestException('No se envio ningun archivo');
    }

    if (VIDEO_MIMES.includes(file.mimetype)) {
      const video = await file.toBuffer();
      if (video.length > MAX_VIDEO_SIZE) {
        throw new BadRequestException(
          `El video excede el tamano maximo de 15 MB (${(video.length / 1024 / 1024).toFixed(1)} MB)`,
        );
      }
      if (!isMp4(video)) {
        throw new BadRequestException('El archivo no es un video MP4 valido');
      }
      const name = `${uuidv4()}.mp4`;
      fs.writeFileSync(path.join(VIDEO_DIR, name), video);
      this.logger.log(`Video subido: ${name} (${video.length} bytes)`);
      return { url: `/uploads/ads/${name}` };
    }

    if (!ALLOWED_MIMES.includes(file.mimetype)) {
      throw new BadRequestException(
        `Tipo de archivo no permitido: ${file.mimetype}. Use JPEG, PNG, WebP o un video MP4.`,
      );
    }

    const buffer = await file.toBuffer();

    if (buffer.length > MAX_SIZE) {
      throw new BadRequestException(
        `El archivo excede el tamano maximo de 5 MB (${(buffer.length / 1024 / 1024).toFixed(1)} MB)`,
      );
    }

    const ext = file.mimetype === 'image/jpeg'
      ? '.jpg'
      : file.mimetype === 'image/png'
        ? '.png'
        : '.webp';

    const filename = `${uuidv4()}${ext}`;
    const filepath = path.join(UPLOAD_DIR, filename);

    fs.writeFileSync(filepath, buffer);
    this.logger.log(`Archivo subido: ${filename} (${buffer.length} bytes)`);

    return { url: `/uploads/vehicles/${filename}` };
  }
}
