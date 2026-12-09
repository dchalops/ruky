import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  Query,
  Body,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';
import { AdminService } from './admin.service';
import {
  ListUsersQueryDto,
  UpdateStatusDto,
  CreateAdminDto,
  UpdateRoleDto,
} from './dto/admin.dto';

@ApiTags('Admin Users')
@ApiBearerAuth()
@Controller('api/v1/admin/users')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get()
  @Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT')
  @ApiOperation({ summary: 'Listar usuarios con filtros' })
  async listUsers(@Query() query: ListUsersQueryDto) {
    return this.adminService.listUsers(query);
  }

  @Get(':id')
  @Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT')
  @ApiOperation({ summary: 'Detalle de usuario' })
  async getUser(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.getUserById(id);
  }

  @Patch(':id/status')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Cambiar status de usuario (ACTIVE/SUSPENDED)' })
  async updateStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStatusDto,
    @CurrentUser() actor: JwtPayload,
  ) {
    return this.adminService.updateStatus(id, dto, actor.sub);
  }

  @Post('admin')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Crear usuario admin' })
  async createAdmin(@Body() dto: CreateAdminDto) {
    return this.adminService.createAdminUser(dto);
  }

  @Patch(':id/role')
  @Roles('SUPER_ADMIN')
  @ApiOperation({ summary: 'Cambiar rol de usuario admin' })
  async updateRole(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoleDto,
  ) {
    return this.adminService.updateRole(id, dto);
  }

  @Get(':id/face')
  @Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT')
  @ApiOperation({ summary: 'Rostro de acceso del usuario (estado y foto de registro)' })
  async getFace(@Param('id', ParseUUIDPipe) id: string) {
    return this.adminService.getFace(id);
  }

  @Delete(':id/face')
  @Roles('ADMIN', 'SUPER_ADMIN')
  @ApiOperation({ summary: 'Restablecer el rostro: el próximo inicio de sesión lo registra de nuevo' })
  async resetFace(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() actor: JwtPayload) {
    return this.adminService.resetFace(id, actor.sub);
  }
}
