import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { FastifyRequest } from 'fastify';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { badRequest } from '../../common/errors';
import { readMultipart } from '../../common/multipart';
import { Role } from '../../common/roles';
import { FcmTokenDto, UpdateDriverProfileDto } from '../profiles/dto/profile.dto';
import { AvailabilityService } from './availability.service';
import { DocumentsService } from './documents.service';
import { DriversService } from './drivers.service';
import { KycService } from './kyc.service';

/** Driver self-service (ruky_driver). */
@ApiTags('DriverProfile')
@ApiBearerAuth()
@Roles(Role.DRIVER)
@Controller('api/v1/drivers/me')
export class DriverMeController {
  constructor(
    private readonly drivers: DriversService,
    private readonly documents: DocumentsService,
    private readonly availability: AvailabilityService,
    private readonly kyc: KycService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Perfil del conductor autenticado (se crea en el primer acceso)' })
  getMe(@CurrentUser() user: AuthUser) {
    return this.drivers.getMe(user);
  }

  @Patch()
  @ApiOperation({ summary: 'Actualizar datos editables del conductor' })
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateDriverProfileDto) {
    return this.drivers.updateMe(user, dto);
  }

  @Post('avatar')
  @HttpCode(HttpStatus.OK)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Subir foto de perfil (campo "avatar"; JPG/PNG/WebP, máx. 5 MB)' })
  async uploadAvatar(@CurrentUser() user: AuthUser, @Req() req: FastifyRequest) {
    const { file } = await readMultipart(req, 'avatar');
    if (!file) throw badRequest('FILE_REQUIRED', 'Falta el archivo en el campo "avatar"');
    return this.drivers.uploadAvatar(user, file.buffer);
  }

  @Post('fcm-token')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Registrar token FCM del dispositivo' })
  async registerFcmToken(@CurrentUser() user: AuthUser, @Body() dto: FcmTokenDto) {
    await this.drivers.registerFcmToken(user, dto);
  }

  @Get('vehicle')
  @ApiOperation({ summary: 'Vehículo asignado (catalog-service vehicles.driver_id)' })
  getVehicle(@CurrentUser() user: AuthUser) {
    return this.drivers.getMyVehicle(user);
  }

  @Get('documents')
  @ApiOperation({ summary: 'Documentos del conductor (último por tipo; arreglo plano)' })
  listDocuments(@CurrentUser() user: AuthUser) {
    return this.documents.listMine(user);
  }

  @Post('documents')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary: 'Subir documento (campos "type", "file" y opcional "expiryDate"; JPG/PNG/PDF, máx. 5 MB)',
  })
  async uploadDocument(@CurrentUser() user: AuthUser, @Req() req: FastifyRequest) {
    const { fields, file } = await readMultipart(req, 'file');
    return this.documents.upload(user, {
      type: fields['type'],
      expiryDate: fields['expiryDate'] || undefined,
      buffer: file?.buffer,
    });
  }

  @Get('kyc')
  @ApiOperation({ summary: 'Estado KYC y documentos requeridos' })
  getKyc(@CurrentUser('userId') userId: string) {
    return this.kyc.getView(userId);
  }

  @Get('status')
  @ApiOperation({ summary: 'Estado operativo (isOnline, earningsToday, tripsToday)' })
  getStatus(@CurrentUser() user: AuthUser) {
    return this.availability.getStatus(user);
  }

  @Post('online')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Conectarse (requiere KYC aprobado y documentos vigentes)' })
  goOnline(@CurrentUser() user: AuthUser) {
    return this.availability.goOnline(user);
  }

  @Post('offline')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Desconectarse (sale de inmediato del índice de despacho)' })
  goOffline(@CurrentUser() user: AuthUser) {
    return this.availability.goOffline(user);
  }
}
