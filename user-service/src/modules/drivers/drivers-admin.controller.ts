import {
  Body,
  Delete,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FastifyReply } from 'fastify';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { ProblemException } from '../../common/errors';
import { ADMIN_ROLES, DRIVER_READ_ROLES, Role, STAFF_READ_ROLES, STAFF_ROLES } from '../../common/roles';
import { PiiAuditService } from '../../infrastructure/audit/pii-audit.service';
import { SignedUrlService } from '../../infrastructure/storage/signed-url.service';
import { UpdateRatingDto } from '../profiles/dto/profile.dto';
import { AvailabilityService } from './availability.service';
import { DocumentsService } from './documents.service';
import { DriversService } from './drivers.service';
import { EmergencyContactsService } from '../emergency-contacts/emergency-contacts.service';
import { KycService } from './kyc.service';
import { SubscriptionService } from './subscription.service';
import { BlockDriverDto, RecordSubscriptionPaymentDto, SetBillingModeDto } from './dto/subscription.dto';
import {
  DriverCountQueryDto,
  ListDriversQueryDto,
  ReviewDocumentDto,
  ReviewKycDto,
  UpdateDriverStatusDto,
} from './dto/driver.dto';

/**
 * Staff driver management (admin-web via admin-bff). RBAC follows
 * admin-web/src/lib/permissions.ts: read = ADMIN, SUPER_ADMIN (+ SERVICE);
 * KYC / document review and status changes = SUPER_ADMIN.
 */
@ApiTags('DriverAdmin')
@ApiBearerAuth()
@Controller('api/v1/users/drivers')
export class DriversAdminController {
  constructor(
    private readonly drivers: DriversService,
    private readonly documents: DocumentsService,
    private readonly kyc: KycService,
    private readonly availability: AvailabilityService,
    private readonly subscriptions: SubscriptionService,
    private readonly audit: PiiAuditService,
    private readonly contacts: EmergencyContactsService,
  ) {}

  @Get()
  @Roles(...DRIVER_READ_ROLES)
  @ApiOperation({ summary: 'Listar conductores (paginado: data,total,page,limit,totalPages)' })
  list(@Query() query: ListDriversQueryDto, @CurrentUser() user: AuthUser) {
    return this.drivers.list(query, user);
  }

  @Get('documents/:docId')
  @Roles(...DRIVER_READ_ROLES)
  @ApiOperation({ summary: 'Metadatos de un documento' })
  async getDocument(
    @Param('docId', ParseUUIDPipe) docId: string,
    @CurrentUser() user: AuthUser,
    @Ip() ip: string,
  ) {
    const doc = await this.documents.getById(docId);
    await this.audit.log({ userId: doc.driverId, accessedBy: user.userId, resource: 'driver_document', action: 'view', ip });
    return this.documents.toDto(doc);
  }

  @Get(':id')
  @Roles(...DRIVER_READ_ROLES)
  @ApiOperation({ summary: 'Detalle de conductor' })
  async getById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Ip() ip: string,
  ) {
    const dto = await this.drivers.getById(id, user);
    await this.audit.log({ userId: id, accessedBy: user.userId, resource: 'driver_profile', action: 'view', ip });
    // Staff (panel) also sees the emergency contacts; services only the profile.
    if (user.role === Role.SERVICE) return dto;
    return { ...dto, emergencyContacts: (await this.contacts.list(id)).data };
  }

  @Get(':id/documents')
  @Roles(...DRIVER_READ_ROLES)
  @ApiOperation({ summary: 'Documentos del conductor (último por tipo, URLs firmadas de corta duración)' })
  async listDocuments(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Ip() ip: string,
  ) {
    await this.drivers.ensureExists(id);
    const docs = await this.documents.listLatest(id);
    await this.audit.log({ userId: id, accessedBy: user.userId, resource: 'driver_documents', action: 'view', ip });
    return docs;
  }

  @Post(':id/documents/:docId/review')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'Aprobar / rechazar documento (reason obligatorio al rechazar)' })
  async reviewDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @Body() dto: ReviewDocumentDto,
    @CurrentUser() user: AuthUser,
    @Ip() ip: string,
  ) {
    const result = await this.documents.review(id, docId, dto, user);
    await this.audit.log({ userId: id, accessedBy: user.userId, resource: 'driver_document', action: 'review', ip });
    return result;
  }

  @Get(':id/kyc')
  @Roles(...DRIVER_READ_ROLES)
  @ApiOperation({ summary: 'Estado KYC del conductor' })
  async getKyc(@Param('id', ParseUUIDPipe) id: string) {
    await this.drivers.ensureExists(id);
    return this.kyc.getView(id);
  }

  @Post(':id/kyc/review')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'Decisión KYC manual (APPROVED / REJECTED)' })
  async reviewKyc(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewKycDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.drivers.ensureExists(id);
    const t = await this.kyc.review(id, dto.status, dto.note?.trim() || null, user.userId);
    await this.documents.afterKycChange(id, t);
    return this.kyc.getView(id);
  }

  @Patch(':id/status')
  @Roles(Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'Cambiar estado operativo (OFFLINE/ONLINE/ON_TRIP/ON_BREAK)' })
  async setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDriverStatusDto,
    @CurrentUser() user: AuthUser,
  ) {
    await this.drivers.ensureExists(id);
    await this.availability.setOperationalStatus(id, dto.onlineStatus);
    return this.drivers.getById(id, user);
  }

  // ── Monthly subscription + administrative block (driver app access) ──

  @Get(':id/subscription')
  @Roles(...STAFF_ROLES)
  @ApiOperation({ summary: 'Suscripción mensual, bloqueo y acceso a la app del conductor' })
  getSubscription(@Param('id', ParseUUIDPipe) id: string) {
    return this.subscriptions.view(id);
  }

  @Post(':id/subscription/payments')
  @Roles(...ADMIN_ROLES)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Registrar pago de la suscripción (cubre desde el primer mes impago)' })
  recordSubscriptionPayment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RecordSubscriptionPaymentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.subscriptions.recordPayment(id, dto, user.userId ?? null);
  }

  @Put(':id/billing-mode')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Modalidad de cobro: SUBSCRIPTION | COMMISSION | null (global)' })
  async setBillingMode(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetBillingModeDto) {
    const view = await this.subscriptions.setBillingMode(id, dto.mode ?? null);
    // Back to SUBSCRIPTION with the month unpaid → out of dispatch.
    await this.availability.enforceAccess(id);
    return view;
  }

  @Put(':id/block')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Bloquear la app del conductor con motivo y mensaje' })
  async blockDriver(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: BlockDriverDto,
    @CurrentUser() user: AuthUser,
  ) {
    const view = await this.subscriptions.block(id, dto.reason, dto.message, user.userId ?? null);
    // Blocked: out of dispatch right away (no ride offers, can't keep working).
    await this.availability.enforceAccess(id);
    return view;
  }

  @Delete(':id/block')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Quitar el bloqueo administrativo' })
  unblockDriver(@Param('id', ParseUUIDPipe) id: string) {
    return this.subscriptions.unblock(id);
  }

  @Patch(':id/rating')
  @Roles(Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'Fijar calificación promedio / total de viajes' })
  setRating(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRatingDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.drivers.setRating(id, dto, user);
  }
}

/** Public, signature-protected download of driver documents. */
@ApiTags('DriverDocuments')
@Controller('api/v1/users/drivers/documents')
export class DocumentFilesController {
  constructor(
    private readonly documents: DocumentsService,
    private readonly signer: SignedUrlService,
  ) {}

  @Get(':docId/file')
  @Public()
  @ApiOperation({ summary: 'Descargar documento mediante URL firmada (exp, sig)' })
  async download(
    @Param('docId', ParseUUIDPipe) docId: string,
    @Query('exp') exp: string | undefined,
    @Query('sig') sig: string | undefined,
    @Res() reply: FastifyReply,
  ) {
    if (!this.signer.verify(docId, exp, sig)) {
      throw new ProblemException(
        HttpStatus.FORBIDDEN,
        'INVALID_SIGNATURE',
        'Enlace inválido',
        'El enlace de descarga es inválido o expiró',
      );
    }
    const doc = await this.documents.getById(docId);
    const buffer = await this.documents.readFile(doc);
    reply
      .header('Content-Type', doc.mimeType)
      .header('Cache-Control', 'private, max-age=300')
      .header('X-Content-Type-Options', 'nosniff')
      .send(buffer);
  }
}

/** Aggregate used by the admin dashboard KPI (admin-bff getOnlineDriversCount, SERVICE token). */
@ApiTags('DriverProfile')
@ApiBearerAuth()
@Controller('api/v1/drivers')
export class DriversPublicController {
  constructor(private readonly drivers: DriversService) {}

  @Get('count')
  @Roles(...STAFF_READ_ROLES)
  @ApiOperation({ summary: 'Número de conductores por estado operativo (default ONLINE)' })
  count(@Query() query: DriverCountQueryDto) {
    return this.drivers.countByStatus(query.status ?? 'ONLINE');
  }
}
