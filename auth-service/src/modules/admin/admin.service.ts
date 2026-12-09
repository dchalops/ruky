import {
  Injectable,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole, UserStatus } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { TokensService } from '../tokens/tokens.service';
import { faceFailKey, faceLockKey } from '../face/face-auth.service';
import {
  ListUsersQueryDto,
  UpdateStatusDto,
  CreateAdminDto,
  UpdateRoleDto,
} from './dto/admin.dto';

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);
  private readonly bcryptRounds: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly rabbitmq: RabbitMQService,
    private readonly tokensService: TokensService,
    private readonly config: ConfigService,
  ) {
    this.bcryptRounds = this.config.getOrThrow<number>('BCRYPT_ROUNDS');
  }

  async listUsers(query: ListUsersQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const skip = (page - 1) * limit;

    const where: Record<string, unknown> = {};

    if (query.role) {
      const roles = query.role.split(',').map((r) => r.trim()) as UserRole[];
      where.role = roles.length === 1 ? roles[0] : { in: roles };
    }
    if (query.status) {
      where.status = query.status as UserStatus;
    }
    if (query.search) {
      where.OR = [
        { firstName: { contains: query.search, mode: 'insensitive' } },
        { lastName: { contains: query.search, mode: 'insensitive' } },
        { email: { contains: query.search, mode: 'insensitive' } },
        { phone: { contains: query.search } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          phone: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
          status: true,
          deletionRequestedAt: true,
          anonymizedAt: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getUserById(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        phone: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        status: true,
        avatarUrl: true,
        language: true,
        deletionRequestedAt: true,
        anonymizedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    if (!user) {
      throw new HttpException(
        {
          type: 'USER_NOT_FOUND',
          title: 'Usuario no encontrado',
          status: 404,
          detail: `No existe un usuario con id ${id}`,
          instance: '/api/v1/admin/users',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    return user;
  }

  async updateStatus(id: string, dto: UpdateStatusDto, actorId: string) {
    const user = await this.prisma.user.findUnique({ where: { id } });

    if (!user) {
      throw new HttpException(
        {
          type: 'USER_NOT_FOUND',
          title: 'Usuario no encontrado',
          status: 404,
          detail: `No existe un usuario con id ${id}`,
          instance: '/api/v1/admin/users',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    if (user.role === 'SUPER_ADMIN') {
      throw new HttpException(
        {
          type: 'CANNOT_MODIFY_SUPER_ADMIN',
          title: 'Operacion no permitida',
          status: 403,
          detail: 'No se puede modificar el estado de un SUPER_ADMIN',
          instance: '/api/v1/admin/users',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: { status: dto.status as UserStatus },
    });

    if (dto.status === 'SUSPENDED') {
      await this.tokensService.revokeAllForUser(id);
      await this.redis.set(`suspended:${id}`, '1', 86400);
      this.logger.warn(`User ${id} suspended by ${actorId}`);
    } else {
      await this.redis.del(`suspended:${id}`);
      this.logger.log(`User ${id} activated by ${actorId}`);
    }

    await this.rabbitmq.publish('user.status_changed', {
      userId: id,
      oldStatus: user.status,
      newStatus: dto.status,
      changedBy: actorId,
      at: new Date().toISOString(),
    });

    return {
      id: updated.id,
      status: updated.status,
      updatedAt: updated.updatedAt,
    };
  }

  async createAdminUser(dto: CreateAdminDto) {
    const existing = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (existing) {
      throw new HttpException(
        {
          type: 'EMAIL_ALREADY_EXISTS',
          title: 'Email ya registrado',
          status: 409,
          detail: `El email ${dto.email} ya esta asociado a una cuenta.`,
          instance: '/api/v1/admin/users/admin',
        },
        HttpStatus.CONFLICT,
      );
    }

    const passwordHash = await bcrypt.hash(dto.password, this.bcryptRounds);

    const user = await this.prisma.user.create({
      data: {
        phone: `+593000${Date.now().toString().slice(-7)}`,
        email: dto.email,
        firstName: dto.firstName,
        lastName: dto.lastName,
        role: dto.role as UserRole,
        status: UserStatus.ACTIVE,
        passwordHash,
      },
    });

    this.logger.log(`Admin user created: ${user.id} (${dto.role})`);

    return {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      status: user.status,
      createdAt: user.createdAt,
    };
  }

  async updateRole(id: string, dto: UpdateRoleDto) {
    const user = await this.prisma.user.findUnique({ where: { id } });

    if (!user) {
      throw new HttpException(
        {
          type: 'USER_NOT_FOUND',
          title: 'Usuario no encontrado',
          status: 404,
          detail: `No existe un usuario con id ${id}`,
          instance: '/api/v1/admin/users',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    if (user.role === 'SUPER_ADMIN') {
      throw new HttpException(
        {
          type: 'CANNOT_MODIFY_SUPER_ADMIN',
          title: 'Operacion no permitida',
          status: 403,
          detail: 'No se puede modificar el rol de un SUPER_ADMIN',
          instance: '/api/v1/admin/users',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: { role: dto.role as UserRole },
    });

    this.logger.log(`User ${id} role changed from ${user.role} to ${dto.role}`);

    return {
      id: updated.id,
      role: updated.role,
      updatedAt: updated.updatedAt,
    };
  }

  /** Face login status + enrollment photo (staff compare it with the ID card). */
  async getFace(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: { id: true, faceTemplate: true },
    });
    if (!user) throw this.userNotFound(id);
    const lockTtl = await this.redis.ttl(faceLockKey(id));
    const face = user.faceTemplate;
    return {
      userId: id,
      enrolled: !!face,
      enrolledAt: face?.enrolledAt ?? null,
      lastVerifiedAt: face?.lastVerifiedAt ?? null,
      locked: lockTtl > 0,
      lockedSeconds: lockTtl > 0 ? lockTtl : 0,
      photo: face ? `data:image/jpeg;base64,${Buffer.from(face.photo).toString('base64')}` : null,
    };
  }

  /**
   * Deletes the face (and any lock): the next sign-in in the app enrolls the
   * face again. Used by support when the user can no longer be recognised.
   */
  async resetFace(id: string, actorId: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: { id: true } });
    if (!user) throw this.userNotFound(id);
    const { count } = await this.prisma.faceTemplate.deleteMany({ where: { userId: id } });
    await this.redis.del(faceLockKey(id));
    await this.redis.del(faceFailKey(id));
    await this.rabbitmq.publish('user.face_reset', { userId: id, resetBy: actorId, at: new Date().toISOString() });
    this.logger.warn(`Face of user ${id} reset by ${actorId} (had face: ${count > 0})`);
    return { userId: id, enrolled: false, reset: true };
  }

  private userNotFound(id: string) {
    return new HttpException(
      {
        type: 'USER_NOT_FOUND',
        title: 'Usuario no encontrado',
        status: 404,
        detail: `No existe un usuario con id ${id}`,
        instance: '/api/v1/admin/users',
      },
      HttpStatus.NOT_FOUND,
    );
  }
}
