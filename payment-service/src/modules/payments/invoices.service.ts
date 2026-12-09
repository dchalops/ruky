import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { createHmac, timingSafeEqual } from 'crypto';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

const STAFF_ROLES = ['ADMIN', 'SUPER_ADMIN', 'SUPPORT'];
const INVOICEABLE_STATUSES = ['SUCCEEDED', 'REVERSED'];
const LINK_TTL_SECONDS = 15 * 60;

/**
 * Invoices for completed payments. The app opens the invoice in an external
 * browser (no Authorization header), so GET /payments/:id/invoice returns a
 * short-lived HMAC-signed URL to the public document endpoint.
 */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async getInvoiceLink(
    paymentId: string,
    user: { userId: string; role: string },
    baseUrl: string,
  ): Promise<{ url: string; invoiceId: string; invoiceNumber: string; expiresAt: string }> {
    const tx = await this.prisma.transaction.findUnique({ where: { id: paymentId } });
    if (!tx || tx.deletedAt) {
      throw new NotFoundException({ type: 'PAYMENT_NOT_FOUND', message: 'Pago no encontrado' });
    }
    if (tx.userId !== user.userId && !STAFF_ROLES.includes(user.role)) {
      throw new ForbiddenException('No puedes ver la factura de este pago');
    }
    if (!INVOICEABLE_STATUSES.includes(tx.status)) {
      throw new ConflictException({
        type: 'PAYMENT_NOT_COMPLETED',
        message: `El pago está en estado ${tx.status}; la factura se emite cuando el pago se completa`,
      });
    }

    const invoice = await this.ensureInvoice(tx);
    const exp = Math.floor(Date.now() / 1000) + LINK_TTL_SECONDS;
    const sig = this.sign(invoice.id, exp);
    return {
      url: `${baseUrl}/api/v1/payments/invoices/${invoice.id}/document?exp=${exp}&sig=${sig}`,
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  /** Renders the printable HTML invoice after validating the signed link. */
  async renderDocument(invoiceId: string, exp: string, sig: string): Promise<string> {
    const expNum = Number(exp);
    if (!Number.isFinite(expNum) || expNum < Date.now() / 1000 || !this.verify(invoiceId, expNum, sig)) {
      throw new ForbiddenException('Enlace de factura inválido o expirado');
    }
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { transaction: true },
    });
    if (!invoice) throw new NotFoundException('Factura no encontrada');
    return renderHtml(invoice);
  }

  private async ensureInvoice(tx: {
    id: string;
    userId: string;
    amount: Prisma.Decimal;
    currency: string;
    createdAt: Date;
  }) {
    const existing = await this.prisma.invoice.findFirst({ where: { transactionId: tx.id } });
    if (existing) return existing;

    // Urban passenger transport is IVA 0% in Ecuador: the fare is the total.
    const date = tx.createdAt.toISOString().slice(0, 10).replace(/-/g, '');
    const invoiceNumber = `RKY-${date}-${tx.id.slice(0, 8).toUpperCase()}`;
    try {
      return await this.prisma.invoice.create({
        data: {
          transactionId: tx.id,
          userId: tx.userId,
          invoiceNumber,
          subtotal: tx.amount,
          tax: 0,
          total: tx.amount,
          currency: tx.currency,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const row = await this.prisma.invoice.findFirst({ where: { transactionId: tx.id } });
        if (row) return row;
      }
      throw error;
    }
  }

  private secret(): string {
    return (
      this.config.get<string>('INVOICE_LINK_SECRET') ||
      this.config.getOrThrow<string>('JWT_ACCESS_SECRET')
    );
  }

  private sign(invoiceId: string, exp: number): string {
    return createHmac('sha256', this.secret()).update(`${invoiceId}.${exp}`).digest('hex');
  }

  private verify(invoiceId: string, exp: number, sig: string): boolean {
    const expected = Buffer.from(this.sign(invoiceId, exp), 'hex');
    const given = Buffer.from(sig ?? '', 'hex');
    return expected.length === given.length && timingSafeEqual(expected, given);
  }
}

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderHtml(inv: {
  invoiceNumber: string;
  subtotal: Prisma.Decimal;
  tax: Prisma.Decimal;
  total: Prisma.Decimal;
  currency: string;
  createdAt: Date;
  transaction: { id: string; bookingId: string | null; type: string; status: string; createdAt: Date };
}): string {
  const money = (d: Prisma.Decimal) => `$${Number(d).toFixed(2)} ${esc(inv.currency)}`;
  const date = inv.transaction.createdAt.toLocaleString('es-EC', { timeZone: 'America/Guayaquil' });
  const concept =
    inv.transaction.type === 'PRE_AUTHORIZATION' ? 'Viaje privado' : 'Viaje en ruta compartida';
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Factura ${esc(inv.invoiceNumber)}</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;max-width:640px;margin:24px auto;padding:0 16px;color:#1a1a1a}
h1{font-size:22px;margin:0}.muted{color:#666;font-size:13px}table{width:100%;border-collapse:collapse;margin-top:24px}
td,th{padding:8px 0;border-bottom:1px solid #eee;text-align:left}td.r,th.r{text-align:right}.total td{font-weight:700;border-bottom:none}
.badge{display:inline-block;padding:2px 8px;border-radius:8px;background:#e3f2fd;color:#0d47a1;font-size:12px}
@media print{.noprint{display:none}}
</style></head><body>
<h1>Ruky — Comprobante de pago</h1>
<p class="muted">Quito, Ecuador · Moneda: USD</p>
<p><strong>N.º</strong> ${esc(inv.invoiceNumber)}<br><strong>Fecha:</strong> ${esc(date)}<br>
<strong>Pago:</strong> ${esc(inv.transaction.id)}${inv.transaction.bookingId ? `<br><strong>Reserva:</strong> ${esc(inv.transaction.bookingId)}` : ''}<br>
${inv.transaction.status === 'REVERSED' ? '<span class="badge">Reembolsado</span>' : ''}</p>
<table><tr><th>Concepto</th><th class="r">Valor</th></tr>
<tr><td>${concept}</td><td class="r">${money(inv.subtotal)}</td></tr>
<tr><td>IVA (0% transporte de pasajeros)</td><td class="r">${money(inv.tax)}</td></tr>
<tr class="total"><td>Total</td><td class="r">${money(inv.total)}</td></tr></table>
<p class="noprint" style="margin-top:24px"><button onclick="window.print()">Imprimir / Guardar PDF</button></p>
</body></html>`;
}
