import '@fastify/multipart';
import {
  BadRequestException,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { TransferReceiptsService } from './transfer-receipts.service';

/** Bank-transfer receipts: the passenger uploads, staff open a signed link. */
@Controller('api/v1/payments/transfer-receipts')
export class TransferReceiptsController {
  constructor(
    private readonly receipts: TransferReceiptsService,
    private readonly prisma: PrismaService,
  ) {}

  /**
   * multipart/form-data with field `file` (JPG, PNG, WEBP or PDF, ≤ 5 MB).
   * Returns {receiptId, mimeType, sizeBytes}; the app sends `receiptId` as
   * `transferReceiptId` in POST /bookings.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async upload(@CurrentUser('userId') userId: string, @Req() req: FastifyRequest) {
    if (!req.isMultipart()) {
      throw new BadRequestException({
        type: 'MULTIPART_REQUIRED',
        message: 'Envía el comprobante como multipart/form-data (campo "file")',
      });
    }
    let buffer: Buffer | undefined;
    try {
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          const data = await part.toBuffer();
          if (part.fieldname === 'file' && !buffer) buffer = data;
        }
      }
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'FST_REQ_FILE_TOO_LARGE' || code === 'FST_FILES_LIMIT' || code === 'FST_PARTS_LIMIT') {
        throw new BadRequestException({
          type: 'FILE_TOO_LARGE',
          message: `El comprobante excede ${Math.round(this.receipts.maxBytes / 1024 / 1024)} MB`,
        });
      }
      throw new BadRequestException({ type: 'INVALID_MULTIPART', message: 'No se pudo leer el archivo' });
    }
    if (!buffer) {
      throw new BadRequestException({ type: 'FILE_REQUIRED', message: 'Adjunta el comprobante (campo "file")' });
    }
    return this.receipts.save(userId, buffer);
  }

  /** Signed link (15 min) from the admin payment detail. */
  @Public()
  @Get(':transactionId/file')
  async file(
    @Param('transactionId', new ParseUUIDPipe()) transactionId: string,
    @Query('exp') exp: string,
    @Query('sig') sig: string,
    @Res() reply: FastifyReply,
  ) {
    this.receipts.assertSigned(transactionId, exp, sig);
    const tx = await this.prisma.transaction.findUnique({ where: { id: transactionId } });
    const meta = (tx?.metadata ?? {}) as Record<string, unknown>;
    const receiptId = typeof meta.transferReceiptId === 'string' ? meta.transferReceiptId : null;
    if (!tx || !receiptId) {
      throw new NotFoundException({ type: 'RECEIPT_NOT_FOUND', message: 'Este pago no tiene comprobante' });
    }
    const { buffer, mimeType } = await this.receipts.read(tx.userId, receiptId);
    reply
      .header('Content-Type', mimeType)
      .header('Content-Disposition', `inline; filename="comprobante-${transactionId.slice(0, 8)}.${receiptId.split('.').pop()}"`)
      .header('Cache-Control', 'private, no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .send(buffer);
  }
}
