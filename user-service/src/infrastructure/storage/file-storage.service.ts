import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { badRequest } from '../../common/errors';

export type StorageArea = 'avatars' | 'documents';

export interface StoredFile {
  /** Path relative to the upload root, e.g. "documents/<driverId>/<uuid>.jpg". */
  key: string;
  mimeType: string;
  sizeBytes: number;
}

export const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];
export const DOCUMENT_MIMES = ['image/jpeg', 'image/png', 'application/pdf'];

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf',
};

/**
 * Local-volume file storage (same approach as catalog-service admin uploads).
 * The content type is detected from magic bytes, never trusted from the
 * client. Swap for S3 in production; keys stay the same.
 */
@Injectable()
export class FileStorageService {
  private readonly logger = new Logger(FileStorageService.name);
  readonly root: string;
  readonly maxBytes: number;

  constructor(config: ConfigService) {
    this.root = path.resolve(config.get<string>('UPLOAD_DIR') || 'uploads');
    this.maxBytes = Number(config.get('MAX_UPLOAD_BYTES') || 5 * 1024 * 1024);
    for (const area of ['avatars', 'documents']) {
      fs.mkdirSync(path.join(this.root, area), { recursive: true });
    }
  }

  static detectMime(buffer: Buffer): string | null {
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'image/jpeg';
    }
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (buffer.length >= 8 && buffer.subarray(0, 8).equals(pngSig)) {
      return 'image/png';
    }
    if (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    ) {
      return 'image/webp';
    }
    if (buffer.length >= 5 && buffer.toString('ascii', 0, 5) === '%PDF-') {
      return 'application/pdf';
    }
    return null;
  }

  async save(
    area: StorageArea,
    buffer: Buffer,
    allowed: string[],
    subdir?: string,
  ): Promise<StoredFile> {
    if (buffer.length === 0) {
      throw badRequest('EMPTY_FILE', 'El archivo está vacío');
    }
    if (buffer.length > this.maxBytes) {
      throw badRequest(
        'FILE_TOO_LARGE',
        `El archivo excede el tamaño máximo de ${Math.round(this.maxBytes / 1024 / 1024)} MB`,
      );
    }
    const mimeType = FileStorageService.detectMime(buffer);
    if (!mimeType || !allowed.includes(mimeType)) {
      const formats = allowed.map((m) => EXTENSIONS[m].slice(1).toUpperCase()).join(', ');
      throw badRequest(
        'INVALID_FILE_TYPE',
        `Tipo de archivo no permitido. Formatos aceptados: ${formats}`,
      );
    }
    const relDir = subdir ? path.posix.join(area, subdir) : area;
    const key = path.posix.join(relDir, `${randomUUID()}${EXTENSIONS[mimeType]}`);
    await fs.promises.mkdir(path.join(this.root, relDir), { recursive: true });
    await fs.promises.writeFile(path.join(this.root, key), buffer);
    this.logger.log(`Stored ${key} (${buffer.length} bytes)`);
    return { key, mimeType, sizeBytes: buffer.length };
  }

  /** Absolute path for a key; refuses anything escaping the upload root. */
  resolve(key: string): string {
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) {
      throw badRequest('INVALID_FILE_KEY', 'Ruta de archivo inválida');
    }
    return full;
  }

  async read(key: string): Promise<Buffer> {
    return fs.promises.readFile(this.resolve(key));
  }

  async remove(key: string | null | undefined): Promise<void> {
    if (!key) return;
    try {
      await fs.promises.unlink(this.resolve(key));
    } catch {
      // already gone
    }
  }
}
