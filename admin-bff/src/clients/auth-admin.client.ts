import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ServiceClient } from './service-client';
import { RedisService } from '../infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../infrastructure/circuit-breaker/circuit-breaker.service';

/**
 * Admin user management (identity, status, roles) lives in auth-service
 * under /api/v1/admin/users. Profiles and drivers live in user-service
 * (see UserServiceClient).
 */
@Injectable()
export class AuthAdminClient extends ServiceClient {
  constructor(
    config: ConfigService,
    redis: RedisService,
    cbService: CircuitBreakerService,
  ) {
    super(
      'auth',
      config.getOrThrow<string>('AUTH_SERVICE_URL'),
      redis,
      cbService,
    );
  }

  async listUsers(
    params: { page?: number; limit?: number; role?: string; status?: string; search?: string },
    token: string,
  ) {
    const query = new URLSearchParams();
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    if (params.role) query.set('role', params.role);
    if (params.status) query.set('status', params.status);
    if (params.search) query.set('search', params.search);
    const qs = query.toString();
    const path = `/api/v1/admin/users${qs ? `?${qs}` : ''}`;
    return this.fetchWithAuth(path, token);
  }

  async getUser(id: string, token: string) {
    return this.fetchWithAuth(`/api/v1/admin/users/${id}`, token);
  }

  async updateUserStatus(id: string, status: string, token: string) {
    return this.fetchMutation('PATCH', `/api/v1/admin/users/${id}/status`, { status }, token);
  }

  async createAdmin(
    dto: { email: string; password: string; firstName: string; lastName: string; role: string },
    token: string,
  ) {
    return this.fetchMutation('POST', '/api/v1/admin/users/admin', dto as Record<string, unknown>, token);
  }

  async updateUserRole(id: string, role: string, token: string) {
    return this.fetchMutation('PATCH', `/api/v1/admin/users/${id}/role`, { role }, token);
  }
}
