import { Injectable, Logger, Inject, BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { TemplateService } from '../templates/template.service';
import { QueueService } from '../queue/queue.service';
import {
  InvalidDeviceTokenError,
  IPushService,
  PUSH_SERVICE,
} from '../../infrastructure/push/push.interface';
import {
  ISmsService,
  SMS_SERVICE,
} from '../../infrastructure/sms/sms.interface';
import {
  IEmailService,
  EMAIL_SERVICE,
} from '../../infrastructure/email/email.interface';
import { ConfigService } from '@nestjs/config';
import { DeviceTokensService } from '../devices/device-tokens.service';
import {
  CATEGORY_CONFIG,
  ConfigurableChannel,
  PREFERENCE_CATEGORIES,
  PreferenceCategory,
  categoryForTemplate,
  routeFor,
} from './notification-categories';

export interface SendNotificationInput {
  userId: string;
  templateKey: string;
  variables: Record<string, string>;
  locale?: 'es' | 'en';
  channels?: string[];
  data?: Record<string, string>;
  idempotencyKey?: string;
  deviceToken?: string;
  phone?: string;
  email?: string;
}

export interface NotificationView {
  id: string;
  channel: string;
  templateKey: string | null;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  isRead: boolean;
  readAt: Date | null;
  route: string | null;
  imageUrl: string | null;
  createdAt: Date;
  sentAt: Date | null;
}

export interface PreferenceView {
  category: PreferenceCategory;
  channel: ConfigurableChannel;
  enabled: boolean;
  isLocked: boolean;
}

/** notifications.idempotency_key is VARCHAR(100) and gets a ":CHANNEL" suffix. */
const MAX_IDEMPOTENCY_KEY = 90;
const ALL_CHANNELS = ['PUSH', 'SMS', 'EMAIL', 'IN_APP'];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly templateService: TemplateService,
    private readonly queueService: QueueService,
    private readonly config: ConfigService,
    private readonly deviceTokens: DeviceTokensService,
    @Inject(PUSH_SERVICE) private readonly pushService: IPushService,
    @Inject(SMS_SERVICE) private readonly smsService: ISmsService,
    @Inject(EMAIL_SERVICE) private readonly emailService: IEmailService,
  ) {}

  async send(input: SendNotificationInput): Promise<void> {
    const idempotencyKey = input.idempotencyKey
      ? normalizeIdempotencyKey(input.idempotencyKey)
      : undefined;

    // Idempotency check (rows are stored as "<key>:<CHANNEL>")
    if (idempotencyKey) {
      const existing = await this.prisma.notification.findFirst({
        where: {
          idempotencyKey: {
            in: ALL_CHANNELS.map((ch) => `${idempotencyKey}:${ch}`),
          },
        },
        select: { id: true },
      });
      if (existing) {
        this.logger.debug(`Idempotent skip: ${idempotencyKey}`);
        return;
      }
    }

    const locale = input.locale ?? 'es';
    const rendered = await this.templateService.render(
      input.templateKey,
      locale,
      input.variables,
    );

    const channels =
      input.channels ??
      (await this.templateService.getChannelDefaults(input.templateKey));

    const template = await this.templateService.getTemplate(input.templateKey);

    // Check user preferences. CRITICAL templates (SOS, ops alerts) go to the
    // operations team, so the end user's opt-outs must not suppress them.
    const filteredChannels =
      template.criticality === 'CRITICAL'
        ? channels
        : await this.filterByPreferences(input.userId, input.templateKey, channels);

    const data: Record<string, string> = { ...(input.data ?? {}) };
    if (!data.route) {
      const route = routeFor(input.templateKey, data);
      if (route) data.route = route;
    }
    data.template_key = input.templateKey;

    for (const channel of filteredChannels) {
      let notification: { id: string };
      try {
        notification = await this.prisma.notification.create({
          data: {
            userId: input.userId,
            channel,
            templateKey: input.templateKey,
            title: rendered.title,
            body: rendered.body,
            data,
            idempotencyKey: idempotencyKey ? `${idempotencyKey}:${channel}` : undefined,
          },
        });
      } catch (error) {
        // Concurrent duplicate delivery of the same event → already handled.
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        ) {
          this.logger.debug(`Duplicate notification ${idempotencyKey}:${channel}`);
          continue;
        }
        throw error;
      }

      const priority = this.mapCriticalityToPriority(template.criticality);

      await this.queueService.enqueue({
        notificationId: notification.id,
        userId: input.userId,
        channel,
        title: rendered.title,
        body: rendered.body,
        data,
        deviceToken: input.deviceToken,
        phone: input.phone,
        email: input.email,
        priority,
      });
    }
  }

  async dispatchToChannel(job: {
    notificationId: string;
    userId?: string;
    channel: string;
    title: string;
    body: string;
    data?: Record<string, string>;
    deviceToken?: string;
    phone?: string;
    email?: string;
  }): Promise<void> {
    let delivered = true;

    switch (job.channel) {
      case 'PUSH':
        delivered = await this.sendPushToUser(job);
        break;
      case 'SMS':
        if (job.phone) {
          await this.smsService.sendSms(job.phone, job.body);
        } else {
          // Fallback: send to admin phone for critical alerts
          const adminPhone = this.config.get<string>('ADMIN_PHONE_NUMBER');
          if (adminPhone) {
            await this.smsService.sendSms(adminPhone, job.body);
          } else {
            delivered = false;
          }
        }
        break;
      case 'EMAIL':
        if (job.email) {
          const htmlBody = `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;"><h2>${job.title}</h2><p>${job.body}</p></div>`;
          await this.emailService.sendEmail(job.email, job.title, htmlBody);
        } else {
          // No event carries the user's e-mail yet (see report).
          this.logger.debug(`EMAIL ${job.notificationId}: no address, skipped`);
          delivered = false;
        }
        break;
      case 'IN_APP':
        // Already persisted in DB, just mark as sent
        break;
    }

    if (delivered) {
      await this.prisma.notification.update({
        where: { id: job.notificationId },
        data: { sentAt: new Date() },
      });
    }
  }

  /**
   * Sends a push to an explicit token or to every registered token of the
   * user. Invalid tokens are pruned. Returns true if at least one succeeded.
   */
  private async sendPushToUser(job: {
    notificationId: string;
    userId?: string;
    title: string;
    body: string;
    data?: Record<string, string>;
    deviceToken?: string;
  }): Promise<boolean> {
    const tokens = job.deviceToken
      ? [job.deviceToken]
      : job.userId
        ? await this.deviceTokens.findTokens(job.userId)
        : [];

    if (tokens.length === 0) {
      this.logger.debug(
        `PUSH ${job.notificationId}: user ${job.userId ?? '?'} has no registered device`,
      );
      return false;
    }

    let ok = 0;
    let lastError: unknown;
    for (const token of tokens) {
      try {
        await this.pushService.sendPush(token, job.title, job.body, job.data);
        ok++;
      } catch (error) {
        if (error instanceof InvalidDeviceTokenError) {
          await this.deviceTokens.removeInvalid(token);
        } else {
          lastError = error;
        }
      }
    }
    // Let BullMQ retry when every token failed for a transient reason.
    if (ok === 0 && lastError) throw lastError;
    return ok > 0;
  }

  /** Legacy listing used by GET /api/v1/notifications (kept for compatibility). */
  async getUserNotifications(
    userId: string,
    options: {
      channel?: string;
      unreadOnly?: boolean;
      limit: number;
      cursor?: string;
    },
  ) {
    const where: Record<string, unknown> = { userId };

    if (options.channel) {
      where.channel = options.channel;
    } else {
      where.channel = 'IN_APP';
    }

    if (options.unreadOnly) {
      where.readAt = null;
    }

    if (options.cursor) {
      where.createdAt = { lt: new Date(options.cursor) };
    }

    const [items, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: options.limit + 1,
      }),
      this.prisma.notification.count({ where }),
    ]);

    const hasMore = items.length > options.limit;
    if (hasMore) items.pop();

    return {
      items,
      nextCursor: hasMore
        ? items[items.length - 1].createdAt.toISOString()
        : null,
      total,
    };
  }

  /**
   * Inbox for the apps (GET /api/v1/notifications/me). Keyset pagination on
   * (createdAt, id); `cursor` is the id of the last item of the previous page
   * (an ISO date is also accepted).
   */
  async listInbox(
    userId: string,
    options: { channel?: string; unreadOnly?: boolean; limit: number; cursor?: string },
  ): Promise<{
    data: NotificationView[];
    nextCursor: string | null;
    hasMore: boolean;
    total: number;
    unreadCount: number;
  }> {
    const base: Prisma.NotificationWhereInput = {
      userId,
      channel: options.channel ?? 'IN_APP',
      ...(options.unreadOnly ? { readAt: null } : {}),
    };

    let where: Prisma.NotificationWhereInput = base;
    if (options.cursor) {
      if (UUID_RE.test(options.cursor)) {
        const anchor = await this.prisma.notification.findFirst({
          where: { id: options.cursor, userId },
          select: { id: true, createdAt: true },
        });
        if (anchor) {
          where = {
            ...base,
            OR: [
              { createdAt: { lt: anchor.createdAt } },
              { createdAt: anchor.createdAt, id: { lt: anchor.id } },
            ],
          };
        }
      } else {
        const date = new Date(options.cursor);
        if (Number.isNaN(date.getTime())) {
          throw new BadRequestException('Invalid cursor');
        }
        where = { ...base, createdAt: { lt: date } };
      }
    }

    const [items, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: options.limit + 1,
      }),
      this.prisma.notification.count({ where: base }),
      this.countUnread(userId),
    ]);

    const hasMore = items.length > options.limit;
    if (hasMore) items.pop();

    return {
      data: items.map(toView),
      nextCursor: hasMore ? items[items.length - 1].id : null,
      hasMore,
      total,
      unreadCount,
    };
  }

  async countUnread(userId: string): Promise<number> {
    return this.prisma.notification.count({
      where: { userId, channel: 'IN_APP', readAt: null },
    });
  }

  async markAsRead(notificationId: string, userId: string): Promise<void> {
    await this.prisma.notification.updateMany({
      where: { id: notificationId, userId },
      data: { readAt: new Date() },
    });
  }

  async markAllAsRead(userId: string): Promise<number> {
    const res = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return res.count;
  }

  // ── Preferences ────────────────────────────────────────────────────────

  async getPreferences(userId: string): Promise<PreferenceView[]> {
    const rows = await this.prisma.userNotificationPreference.findMany({
      where: { userId, category: { in: [...PREFERENCE_CATEGORIES] } },
    });
    const stored = new Map(rows.map((r) => [`${r.category}:${r.channel}`, r.enabled]));

    const out: PreferenceView[] = [];
    for (const category of PREFERENCE_CATEGORIES) {
      const cfg = CATEGORY_CONFIG[category];
      for (const channel of cfg.channels) {
        out.push({
          category,
          channel,
          enabled: cfg.locked
            ? true
            : stored.get(`${category}:${channel}`) ?? cfg.defaultEnabled,
          isLocked: cfg.locked,
        });
      }
    }
    return out;
  }

  async updatePreferences(
    userId: string,
    updates: Array<{ category: string; channel: string; enabled: boolean }>,
  ): Promise<PreferenceView[]> {
    for (const u of updates) {
      const category = u.category as PreferenceCategory;
      const cfg = CATEGORY_CONFIG[category];
      if (!cfg || !cfg.channels.includes(u.channel as ConfigurableChannel)) {
        throw new BadRequestException(
          `Unsupported preference ${u.category}/${u.channel}`,
        );
      }
      if (cfg.locked) {
        throw new BadRequestException(
          `Las notificaciones de ${u.category} son obligatorias y no se pueden desactivar`,
        );
      }
    }

    await this.prisma.$transaction(
      updates.map((u) =>
        this.prisma.userNotificationPreference.upsert({
          where: {
            userId_category_channel: {
              userId,
              category: u.category,
              channel: u.channel,
            },
          },
          create: { userId, category: u.category, channel: u.channel, enabled: u.enabled },
          update: { enabled: u.enabled },
        }),
      ),
    );

    return this.getPreferences(userId);
  }

  private async filterByPreferences(
    userId: string,
    templateKey: string,
    channels: string[],
  ): Promise<string[]> {
    const category = categoryForTemplate(templateKey);
    const cfg = CATEGORY_CONFIG[category];
    if (cfg.locked) return channels;

    const preferences = await this.prisma.userNotificationPreference.findMany({
      where: { userId, category },
    });
    const stored = new Map(preferences.map((p) => [p.channel, p.enabled]));

    // IN_APP (the inbox) is never filtered.
    return channels.filter(
      (ch) => ch === 'IN_APP' || (stored.get(ch) ?? cfg.defaultEnabled),
    );
  }

  private mapCriticalityToPriority(
    criticality: string,
  ): 'high' | 'normal' | 'low' {
    switch (criticality) {
      case 'CRITICAL':
        return 'high';
      case 'HIGH':
        return 'normal';
      default:
        return 'low';
    }
  }
}

function toView(n: {
  id: string;
  channel: string;
  templateKey: string | null;
  title: string;
  body: string;
  data: Prisma.JsonValue | null;
  readAt: Date | null;
  sentAt: Date | null;
  createdAt: Date;
}): NotificationView {
  const data =
    n.data && typeof n.data === 'object' && !Array.isArray(n.data)
      ? (n.data as Record<string, unknown>)
      : null;
  return {
    id: n.id,
    channel: n.channel,
    templateKey: n.templateKey,
    title: n.title,
    body: n.body,
    data,
    isRead: n.readAt !== null,
    readAt: n.readAt,
    route: routeFor(n.templateKey, data),
    imageUrl: data && typeof data.image_url === 'string' ? data.image_url : null,
    createdAt: n.createdAt,
    sentAt: n.sentAt,
  };
}

export function normalizeIdempotencyKey(key: string): string {
  if (key.length <= MAX_IDEMPOTENCY_KEY) return key;
  return `h:${createHash('sha256').update(key).digest('hex')}`;
}
