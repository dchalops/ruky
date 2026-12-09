import { Injectable, Logger } from '@nestjs/common';
import { AuthAdminClient } from '../../clients/auth-admin.client';
import {
  ListUsersQueryDto,
  UpdateStatusDto,
  CreateAdminDto,
  UpdateRoleDto,
} from './dto/users.dto';

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(private readonly userClient: AuthAdminClient) {}

  async listUsers(query: ListUsersQueryDto, token: string) {
    return this.userClient.listUsers(query, token);
  }

  async getUser(id: string, token: string) {
    return this.userClient.getUser(id, token);
  }

  async updateStatus(id: string, dto: UpdateStatusDto, token: string) {
    return this.userClient.updateUserStatus(id, dto.status, token);
  }

  async createAdmin(dto: CreateAdminDto, token: string) {
    return this.userClient.createAdmin(dto, token);
  }

  async updateRole(id: string, dto: UpdateRoleDto, token: string) {
    return this.userClient.updateUserRole(id, dto.role, token);
  }
}
