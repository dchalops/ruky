import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationsService } from '../notifications/notifications.service';

type ChatKind = 'RIDE' | 'BOOKING';

interface Participants {
  passengerId: string;
  driverId: string | null;
  /** Writing allowed (trip still active). */
  open: boolean;
}

const RIDE_OPEN = ['ASSIGNED', 'DRIVER_ARRIVED', 'ON_TRIP'];
const BOOKING_OPEN = ['PAID', 'ASSIGNED', 'DRIVER_ON_WAY', 'DRIVER_ARRIVED', 'ON_BOARD'];

export class SendChatDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  body!: string;
}

/**
 * Driver ↔ passenger chat of one trip. Access is proven by reading the trip
 * with the caller's own token (dispatch / booking enforce that only the
 * passenger or the assigned driver can read it). Messages are pushed to the
 * other participant; the apps poll for new ones while the screen is open.
 */
@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly access = new Map<string, { p: Participants; at: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  private async participants(kind: ChatKind, id: string, user: AuthUser, authorization?: string) {
    const key = `${user.userId}:${kind}:${id}`;
    const hit = this.access.get(key);
    if (hit && Date.now() - hit.at < 30_000) return hit.p;

    const url =
      kind === 'RIDE'
        ? `${this.config.get<string>('DISPATCH_SERVICE_URL') || 'http://dispatch-service:3008'}/api/v1/dispatch/request/${id}`
        : `${this.config.get<string>('BOOKING_SERVICE_URL') || 'http://booking-service:3004'}/api/v1/bookings/${id}`;
    const res = await fetch(url, {
      headers: { Authorization: authorization ?? '' },
      signal: AbortSignal.timeout(4000),
    }).catch(() => null);
    if (!res) throw new BadRequestException({ type: 'TRIP_UNAVAILABLE', message: 'No pudimos verificar el viaje' });
    if (res.status === 403 || res.status === 404) {
      throw new NotFoundException({ type: 'TRIP_NOT_FOUND', message: 'Viaje no encontrado' });
    }
    const t = (await res.json()) as Record<string, unknown>;
    const p: Participants =
      kind === 'RIDE'
        ? {
            passengerId: String(t.passenger_id ?? ''),
            driverId: (t.driver_id as string | null) ?? null,
            open: RIDE_OPEN.includes(String(t.status)),
          }
        : {
            passengerId: String(t.userId ?? ''),
            driverId: (t.driverId as string | null) ?? null,
            open: BOOKING_OPEN.includes(String(t.status)) && !!t.driverId,
          };
    if (user.userId !== p.passengerId && user.userId !== p.driverId) {
      throw new ForbiddenException({ type: 'NOT_A_PARTICIPANT', message: 'No participas en este viaje' });
    }
    this.access.set(key, { p, at: Date.now() });
    if (this.access.size > 10_000) this.access.clear();
    return p;
  }

  async list(kind: ChatKind, id: string, user: AuthUser, authorization?: string, after?: string) {
    const p = await this.participants(kind, id, user, authorization);
    const conversation = `${kind}:${id}`;
    const since = after ? new Date(after) : null;
    const rows = await this.prisma.chatMessage.findMany({
      where: { conversation, ...(since && !isNaN(since.getTime()) ? { createdAt: { gt: since } } : {}) },
      orderBy: { createdAt: 'asc' },
      take: 200,
    });
    // The other participant's messages are now read.
    await this.prisma.chatMessage.updateMany({
      where: { conversation, senderId: { not: user.userId }, readAt: null },
      data: { readAt: new Date() },
    });
    return {
      canWrite: p.open,
      data: rows.map((m) => ({
        id: m.id,
        mine: m.senderId === user.userId,
        senderRole: m.senderRole,
        body: m.body,
        createdAt: m.createdAt,
        read: m.readAt != null,
      })),
    };
  }

  async send(kind: ChatKind, id: string, user: AuthUser, body: string, authorization?: string) {
    const p = await this.participants(kind, id, user, authorization);
    if (!p.open) {
      throw new BadRequestException({ type: 'CHAT_CLOSED', message: 'El chat se cierra cuando el viaje termina' });
    }
    const text = body.trim().slice(0, 500);
    if (!text) throw new BadRequestException({ type: 'EMPTY_MESSAGE', message: 'Escribe un mensaje' });
    const isDriver = user.userId === p.driverId;
    const msg = await this.prisma.chatMessage.create({
      data: {
        conversation: `${kind}:${id}`,
        senderId: user.userId,
        senderRole: isDriver ? 'DRIVER' : 'PASSENGER',
        body: text,
      },
    });
    const to = isDriver ? p.passengerId : p.driverId;
    if (to) {
      await this.notifications
        .send({
          userId: to,
          templateKey: 'chat.message',
          variables: { sender: isDriver ? 'Tu conductor' : 'Tu pasajero', body: text.slice(0, 120) },
          data: { route: `/chat/${kind.toLowerCase()}/${id}`, kind, trip_id: id },
          idempotencyKey: `chat:${msg.id}`,
        })
        .catch((e) => this.logger.warn(`chat push failed: ${e}`));
    }
    return { id: msg.id, mine: true, senderRole: msg.senderRole, body: msg.body, createdAt: msg.createdAt, read: false };
  }
}

const KINDS: Record<string, ChatKind> = { ride: 'RIDE', booking: 'BOOKING' };

function kindOf(raw: string): ChatKind {
  const k = KINDS[raw?.toLowerCase()];
  if (!k) throw new BadRequestException({ type: 'INVALID_KIND', message: 'kind debe ser ride o booking' });
  return k;
}

@Controller('api/v1/chat')
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  /** ?after=ISO → {canWrite, data: [{id, mine, senderRole, body, createdAt, read}]} */
  @Get(':kind/:id/messages')
  list(
    @Param('kind') kind: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthUser,
    @Headers('authorization') authorization?: string,
    @Query('after') after?: string,
  ) {
    return this.chat.list(kindOf(kind), id, user, authorization, after);
  }

  @Post(':kind/:id/messages')
  @HttpCode(HttpStatus.CREATED)
  send(
    @Param('kind') kind: string,
    @Param('id', new ParseUUIDPipe()) id: string,
    @CurrentUser() user: AuthUser,
    @Body() dto: SendChatDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.chat.send(kindOf(kind), id, user, dto.body, authorization);
  }
}

@Module({
  imports: [ConfigModule, NotificationsModule],
  controllers: [ChatController],
  providers: [ChatService, PrismaService],
})
export class ChatModule {}
