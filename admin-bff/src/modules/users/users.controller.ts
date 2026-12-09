import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Param,
  ParseUUIDPipe,
  Query,
  Body,
  Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Roles } from '../../common/decorators/roles.decorator';
import { ServiceProxy } from '../../common/proxy/service-proxy';
import { UsersService } from './users.service';
import {
  ListUsersQueryDto,
  UpdateStatusDto,
  CreateAdminDto,
  UpdateRoleDto,
} from './dto/users.dto';

@Controller('api/v1/admin/users')
export class UsersController {
  private readonly auth: ServiceProxy;

  constructor(
    private readonly usersService: UsersService,
    config: ConfigService,
  ) {
    this.auth = new ServiceProxy('auth', config.getOrThrow<string>('AUTH_SERVICE_URL'));
  }

  @Get()
  @Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT')
  async listUsers(@Query() query: ListUsersQueryDto, @Req() req: any) {
    return this.usersService.listUsers(query, this.extractToken(req));
  }

  @Get(':id')
  @Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT')
  async getUser(@Param('id') id: string, @Req() req: any) {
    return this.usersService.getUser(id, this.extractToken(req));
  }

  @Patch(':id/status')
  @Roles('SUPER_ADMIN')
  async updateStatus(
    @Param('id') id: string,
    @Body() dto: UpdateStatusDto,
    @Req() req: any,
  ) {
    return this.usersService.updateStatus(id, dto, this.extractToken(req));
  }

  @Post('admin')
  @Roles('SUPER_ADMIN')
  async createAdmin(@Body() dto: CreateAdminDto, @Req() req: any) {
    return this.usersService.createAdmin(dto, this.extractToken(req));
  }

  @Patch(':id/role')
  @Roles('SUPER_ADMIN')
  async updateRole(
    @Param('id') id: string,
    @Body() dto: UpdateRoleDto,
    @Req() req: any,
  ) {
    return this.usersService.updateRole(id, dto, this.extractToken(req));
  }

  /** Face login: status + enrollment photo (compare with the ID card in KYC). */
  @Get(':id/face')
  @Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT')
  getFace(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.auth.forward({ method: 'GET', path: `/api/v1/admin/users/${id}/face`, authorization: req.headers.authorization });
  }

  /** Deletes the face: the next sign-in in the app enrolls it again. */
  @Delete(':id/face')
  @Roles('ADMIN', 'SUPER_ADMIN')
  resetFace(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.auth.forward({ method: 'DELETE', path: `/api/v1/admin/users/${id}/face`, authorization: req.headers.authorization });
  }

  private extractToken(req: any): string {
    const auth = req.headers.authorization ?? '';
    return auth.replace('Bearer ', '');
  }
}
