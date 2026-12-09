import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Param,
  ParseUUIDPipe,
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
import { ADMIN_ROLES, Role, STAFF_READ_ROLES } from '../../common/roles';
import { PiiAuditService } from '../../infrastructure/audit/pii-audit.service';
import {
  FcmTokenDto,
  UpdateClientProfileDto,
  UpdateRatingDto,
} from '../profiles/dto/profile.dto';
import { ClientsService } from './clients.service';
import { EmergencyContactsService } from '../emergency-contacts/emergency-contacts.service';

/** Passenger self-service profile (ruky_app). */
@ApiTags('ClientProfile')
@ApiBearerAuth()
@Roles(Role.CLIENT)
@Controller('api/v1/users/me')
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  @ApiOperation({ summary: 'Perfil del pasajero autenticado (se crea en el primer acceso)' })
  getMe(@CurrentUser() user: AuthUser) {
    return this.clients.getMe(user);
  }

  @Patch()
  @ApiOperation({ summary: 'Actualizar nombre, apellido, email y bio' })
  updateMe(@CurrentUser() user: AuthUser, @Body() dto: UpdateClientProfileDto) {
    return this.clients.updateMe(user, dto);
  }

  @Delete()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: 'Solicitar eliminación de cuenta (gracia de 7 días, luego anonimización)' })
  requestDeletion(@CurrentUser() user: AuthUser) {
    return this.clients.requestDeletion(user);
  }

  @Post('deletion/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancelar una solicitud de eliminación durante el periodo de gracia' })
  cancelDeletion(@CurrentUser() user: AuthUser) {
    return this.clients.cancelDeletion(user);
  }

  @Post('avatar')
  @HttpCode(HttpStatus.OK)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Subir foto de perfil (campo "avatar"; JPG/PNG/WebP, máx. 5 MB)' })
  async uploadAvatar(@CurrentUser() user: AuthUser, @Req() req: FastifyRequest) {
    const { file } = await readMultipart(req, 'avatar');
    if (!file) throw badRequest('FILE_REQUIRED', 'Falta el archivo en el campo "avatar"');
    return this.clients.uploadAvatar(user, file.buffer);
  }

  @Post('fcm-token')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Registrar token FCM del dispositivo' })
  async registerFcmToken(@CurrentUser() user: AuthUser, @Body() dto: FcmTokenDto) {
    await this.clients.registerFcmToken(user, dto);
  }
}

/** Staff / internal access to client profiles. */
@ApiTags('ClientProfile')
@ApiBearerAuth()
@Controller('api/v1/users/clients')
export class ClientsAdminController {
  constructor(
    private readonly clients: ClientsService,
    private readonly audit: PiiAuditService,
    private readonly contacts: EmergencyContactsService,
  ) {}

  @Get(':id')
  @Roles(...STAFF_READ_ROLES)
  @ApiOperation({ summary: 'Perfil de cliente por ID (ADMIN, SUPER_ADMIN, SUPPORT, SERVICE)' })
  async getById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
    @Ip() ip: string,
  ) {
    const dto = await this.clients.getById(id);
    await this.audit.log({ userId: id, accessedBy: user.userId, resource: 'client_profile', action: 'view', ip });
    // Staff (panel) also sees the emergency contacts; services only the profile.
    if (user.role === Role.SERVICE) return dto;
    return { ...dto, emergencyContacts: (await this.contacts.list(id)).data };
  }

  @Patch(':id/rating')
  @Roles(...ADMIN_ROLES)
  @ApiOperation({ summary: 'Fijar calificación promedio / total de viajes del cliente' })
  setRating(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRatingDto) {
    return this.clients.setRating(id, dto);
  }
}
