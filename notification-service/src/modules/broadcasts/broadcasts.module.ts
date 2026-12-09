import { Body, Controller, Get, HttpCode, HttpStatus, Injectable, Logger, Module, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationsService } from '../notifications/notifications.service';

export const BROADCAST_AUDIENCES = ['USER', 'ROUTE', 'ALL_PASSENGERS', 'ALL_DRIVERS', 'ALL'] as const;
const MAX_RECIPIENTS = 50_000;

export class CreateBroadcastDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  message!: string;

  @IsIn(BROADCAST_AUDIENCES as unknown as string[])
  audience!: string;

  /** Human description for the history ("Ruta MM-01 · 2026-12-03 07:00"). */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  audienceLabel?: string;

  /** Recipients already resolved by admin-bff. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_RECIPIENTS)
  @IsUUID('all', { each: true })
  @Type(() => String)
  userIds!: string[];
}

/**
 * Announcements from the panel (Panel → Avisos): one notification per
 * recipient (push + in-app inbox), template `admin.announcement`. Recipients
 * come resolved from admin-bff (user, route passengers, everyone…); sending
 * runs in the background and the history shows the progress.
 */
@Injectable()
export class BroadcastsService {
  private readonly logger = new Logger(BroadcastsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(dto: CreateBroadcastDto, createdBy: string | null) {
    const userIds = [...new Set(dto.userIds.map((u) => u.toLowerCase()))];
    const broadcast = await this.prisma.broadcast.create({
      data: {
        title: dto.title.trim(),
        message: dto.message.trim(),
        audience: dto.audience,
        audienceLabel: dto.audienceLabel?.trim() || null,
        recipients: userIds.length,
        createdBy,
      },
    });
    void this.deliver(broadcast.id, broadcast.title, broadcast.message, userIds);
    return broadcast;
  }

  /** Sends one by one (push providers rate-limit); progress every 25. */
  async deliver(id: string, title: string, message: string, userIds: string[]): Promise<number> {
    let sent = 0;
    for (const userId of userIds) {
      try {
        await this.notifications.send({
          userId,
          templateKey: 'admin.announcement',
          variables: { title, message },
          data: { broadcast_id: id, route: '/notifications' },
          idempotencyKey: `broadcast:${id}:${userId}`,
        });
        sent++;
      } catch (e) {
        this.logger.warn(`Broadcast ${id} to ${userId} failed: ${(e as Error).message}`);
      }
      if (sent % 25 === 0) await this.prisma.broadcast.update({ where: { id }, data: { sent } }).catch(() => undefined);
    }
    await this.prisma.broadcast
      .update({ where: { id }, data: { sent, finishedAt: new Date() } })
      .catch(() => undefined);
    this.logger.log(`Broadcast ${id}: ${sent}/${userIds.length} sent`);
    return sent;
  }

  list() {
    return this.prisma.broadcast.findMany({ orderBy: { createdAt: 'desc' }, take: 50 });
  }
}

/** Reached through admin-bff (`/api/v1/admin/announcements`). */
@Controller('api/v1/notifications/admin/broadcasts')
@Roles('ADMIN', 'SUPER_ADMIN')
export class BroadcastsController {
  constructor(private readonly broadcasts: BroadcastsService) {}

  @Get()
  async list() {
    return { data: await this.broadcasts.list() };
  }

  @Post()
  @HttpCode(HttpStatus.ACCEPTED)
  create(@Body() dto: CreateBroadcastDto, @CurrentUser('userId') userId: string) {
    return this.broadcasts.create(dto, userId ?? null);
  }
}

@Module({
  imports: [NotificationsModule],
  controllers: [BroadcastsController],
  providers: [BroadcastsService, PrismaService],
})
export class BroadcastsModule {}
