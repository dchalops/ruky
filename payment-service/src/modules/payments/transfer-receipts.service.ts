import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

/** Receipt files a passenger may upload for a bank-transfer booking. */
const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};
const EXT_MIME: Record<string, string> = Object.fromEntries(
  Object.entries(MIME_EXT).map(([mime, ext]) => [ext, mime]),
);

/** `<uuid>.<ext>` as returned by upload(); anything else is rejected. */
const RECEIPT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp|pdf)$/;

const LINK_TTL_SECONDS = 15 * 60;

/**
 * Bank-transfer receipts on the local volume (UPLOAD_DIR, docker volume
 * `payment_uploads`): `transfer-receipts/<userId>/<uuid>.<ext>`. The type is
 * detected from magic bytes, never trusted from the client. Staff open a
 * receipt through a short-lived HMAC-signed link (like invoices).
 */
@Injectable()
export class TransferReceiptsService {
  private readonly root: string;
  readonly maxBytes: number;

  constructor(private readonly config: ConfigService) {
    this.root = path.resolve(config.get<string>('UPLOAD_DIR') || 'uploads', 'transfer-receipts');
    this.maxBytes = Number(config.get('MAX_UPLOAD_BYTES') || 5 * 1024 * 1024);
    fs.mkdirSync(this.root, { recursive: true });
  }

  static detectMime(buffer: Buffer): string | null {
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'image/jpeg';
    }
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (buffer.length >= 8 && buffer.subarray(0, 8).equals(png)) return 'image/png';
    if (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    ) {
      return 'image/webp';
    }
    if (buffer.length >= 5 && buffer.toString('ascii', 0, 5) === '%PDF-') return 'application/pdf';
    return null;
  }

  async save(userId: string, buffer: Buffer): Promise<{ receiptId: string; mimeType: string; sizeBytes: number }> {
    if (buffer.length === 0) {
      throw new BadRequestException({ type: 'EMPTY_FILE', message: 'El archivo está vacío' });
    }
    if (buffer.length > this.maxBytes) {
      throw new BadRequestException({
        type: 'FILE_TOO_LARGE',
        message: `El comprobante excede ${Math.round(this.maxBytes / 1024 / 1024)} MB`,
      });
    }
    const mimeType = TransferReceiptsService.detectMime(buffer);
    if (!mimeType) {
      throw new BadRequestException({
        type: 'UNSUPPORTED_FILE_TYPE',
        message: 'Sube una foto (JPG, PNG) o un PDF del comprobante',
      });
    }
    const receiptId = `${randomUUID()}.${MIME_EXT[mimeType]}`;
    const dir = this.userDir(userId);
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, receiptId), buffer);
    return { receiptId, mimeType, sizeBytes: buffer.length };
  }

  /** True when `receiptId` is a file this passenger uploaded. */
  exists(userId: string, receiptId: string | undefined | null): boolean {
    if (!receiptId || !RECEIPT_ID_RE.test(receiptId)) return false;
    return fs.existsSync(path.join(this.userDir(userId), receiptId));
  }

  mimeOf(receiptId: string): string {
    return EXT_MIME[receiptId.split('.').pop() ?? ''] ?? 'application/octet-stream';
  }

  async read(userId: string, receiptId: string): Promise<{ buffer: Buffer; mimeType: string }> {
    if (!this.exists(userId, receiptId)) {
      throw new NotFoundException({ type: 'RECEIPT_NOT_FOUND', message: 'Comprobante no encontrado' });
    }
    const buffer = await fs.promises.readFile(path.join(this.userDir(userId), receiptId));
    return { buffer, mimeType: this.mimeOf(receiptId) };
  }

  /** Relative signed path to a transaction's receipt (served by Kong / the admin proxy). */
  signedPath(transactionId: string): { url: string; expiresAt: string } {
    const exp = Math.floor(Date.now() / 1000) + LINK_TTL_SECONDS;
    return {
      url: `/api/v1/payments/transfer-receipts/${transactionId}/file?exp=${exp}&sig=${this.sign(transactionId, exp)}`,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  assertSigned(transactionId: string, exp: string, sig: string): void {
    const expNum = Number(exp);
    const expected = Buffer.from(this.sign(transactionId, expNum), 'hex');
    const given = Buffer.from(sig ?? '', 'hex');
    const valid =
      Number.isFinite(expNum) &&
      expNum >= Date.now() / 1000 &&
      expected.length === given.length &&
      timingSafeEqual(expected, given);
    if (!valid) throw new ForbiddenException('Enlace del comprobante inválido o expirado');
  }

  private userDir(userId: string): string {
    // userId comes from the JWT / our own DB (UUID): no traversal possible,
    // but keep the guard anyway.
    const dir = path.resolve(this.root, userId);
    if (!dir.startsWith(this.root + path.sep)) throw new ForbiddenException();
    return dir;
  }

  private sign(transactionId: string, exp: number): string {
    const secret =
      this.config.get<string>('INVOICE_LINK_SECRET') || this.config.getOrThrow<string>('JWT_ACCESS_SECRET');
    return createHmac('sha256', secret).update(`receipt.${transactionId}.${exp}`).digest('hex');
  }
}
