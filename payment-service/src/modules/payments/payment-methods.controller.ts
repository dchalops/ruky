import {
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FastifyReply, FastifyRequest } from 'fastify';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PaymentMethodsService } from './payment-methods.service';
import { InvoicesService } from './invoices.service';
import { InvoiceDocumentQuery, PaymentIdParam, PaymentMethodIdParam } from './dto/payment-methods.dto';

interface AuthUser {
  userId: string;
  role: string;
}

/** Passenger saved cards (Stripe). */
@Controller('api/v1/payments/methods')
export class PaymentMethodsController {
  constructor(private readonly methods: PaymentMethodsService) {}

  /** {data: [{id, type, brand, last4, expiryMonth, expiryYear, isDefault}]} */
  @Get()
  async list(@CurrentUser('userId') userId: string) {
    return { data: await this.methods.list(userId) };
  }

  /** {url, sessionId, expiresAt} — hosted Stripe Checkout in setup mode. */
  @Post('setup')
  @HttpCode(HttpStatus.CREATED)
  async setup(@CurrentUser('userId') userId: string) {
    return this.methods.createSetup(userId);
  }

  @Patch(':id/default')
  async setDefault(@CurrentUser('userId') userId: string, @Param() params: PaymentMethodIdParam) {
    return { data: await this.methods.setDefault(userId, params.id) };
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@CurrentUser('userId') userId: string, @Param() params: PaymentMethodIdParam) {
    await this.methods.remove(userId, params.id);
  }
}

@Controller('api/v1/payments')
export class InvoicesController {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly config: ConfigService,
  ) {}

  /** {url, invoiceId, invoiceNumber, expiresAt}; url is signed and valid 15 min. */
  @Get(':paymentId/invoice')
  async getInvoice(
    @Param() params: PaymentIdParam,
    @CurrentUser() user: AuthUser,
    @Req() req: FastifyRequest,
    @Headers('x-forwarded-host') fwdHost?: string,
  ) {
    return this.invoices.getInvoiceLink(params.paymentId, user, this.publicBaseUrl(req, fwdHost));
  }

  @Public()
  @Get('invoices/:invoiceId/document')
  async document(
    @Param('invoiceId') invoiceId: string,
    @Query() query: InvoiceDocumentQuery,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const html = await this.invoices.renderDocument(invoiceId, query.exp, query.sig);
    reply.header('Content-Type', 'text/html; charset=utf-8');
    reply.header('Cache-Control', 'private, no-store');
    return html;
  }

  /** PUBLIC_API_BASE_URL, else the host the client used (Kong X-Forwarded-*). */
  private publicBaseUrl(req: FastifyRequest, fwdHost?: string): string {
    const configured = this.config.get<string>('PUBLIC_API_BASE_URL');
    if (configured) return configured.replace(/\/$/, '');
    const h = req.headers;
    const proto = (h['x-forwarded-proto'] as string | undefined)?.split(',')[0] ?? 'http';
    if (fwdHost) {
      const host = fwdHost.split(',')[0].trim();
      const port = (h['x-forwarded-port'] as string | undefined)?.split(',')[0];
      const defaultPort = (proto === 'https' && port === '443') || (proto === 'http' && port === '80');
      return `${proto}://${host}${port && !defaultPort && !host.includes(':') ? `:${port}` : ''}`;
    }
    return `${proto}://${h.host ?? 'localhost:3009'}`;
  }
}
