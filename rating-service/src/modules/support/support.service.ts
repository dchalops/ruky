import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { UserClient } from '../../clients/user.client';
import {
  SupportRepository,
  TicketWithCount,
  TicketWithMessages,
} from './support.repository';
import {
  AddSupportMessageDto,
  CreateSupportTicketDto,
  ListMyTicketsQueryDto,
  ListTicketsQueryDto,
  PaginatedTickets,
  TicketMessageResponse,
  TicketPriority,
  TicketResponse,
  TicketStatus,
  UpdateSupportTicketDto,
} from './dto/support.dto';

export interface AuthUser {
  userId: string;
  role: string;
}

const DEFAULT_LIMIT = 20;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SORTABLE_FIELDS: Record<string, keyof Prisma.SupportTicketOrderByWithRelationInput> = {
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
  lastMessageAt: 'lastMessageAt',
  status: 'status',
  priority: 'priority',
  subject: 'subject',
  userName: 'userName',
};

type MessageRow = {
  id: string;
  ticketId: string;
  senderId: string;
  senderName: string | null;
  senderRole: string;
  content: string;
  createdAt: Date;
};

@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);

  constructor(
    private readonly repo: SupportRepository,
    private readonly userClient: UserClient,
    private readonly rabbitmq: RabbitMQService,
  ) {}

  // ─── User-facing ──────────────────────────────────────────────

  async createTicket(
    user: AuthUser,
    dto: CreateSupportTicketDto,
    authorization?: string,
  ): Promise<TicketResponse> {
    const userName = await this.userClient.getDisplayName(authorization);
    const body = dto.body?.trim();
    const now = new Date();

    const ticket = await this.repo.createTicket({
      userId: user.userId,
      userName,
      userRole: user.role ?? 'CLIENT',
      subject: dto.subject,
      category: dto.category ?? null,
      bookingId: dto.bookingId ?? null,
      status: 'OPEN',
      priority: 'MEDIUM',
      lastMessageAt: body ? now : null,
      messages: body
        ? {
            create: {
              senderId: user.userId,
              senderName: userName,
              senderRole: 'USER',
              content: body,
              createdAt: now,
            },
          }
        : undefined,
    });

    await this.publish('support.ticket.created', {
      ticketId: ticket.id,
      userId: ticket.userId,
      userRole: ticket.userRole,
      subject: ticket.subject,
      category: ticket.category,
      bookingId: ticket.bookingId,
    });

    return this.toTicket(ticket, true);
  }

  async listMyTickets(
    userId: string,
    query: ListMyTicketsQueryDto,
  ): Promise<PaginatedTickets> {
    const where: Prisma.SupportTicketWhereInput = { userId };
    if (query.status?.length) where.status = { in: query.status };
    return this.paginate(where, [{ createdAt: 'desc' }], query.page, query.limit);
  }

  async getMyTicket(userId: string, ticketId: string): Promise<TicketResponse> {
    const ticket = await this.findOwnedTicket(userId, ticketId);
    return this.toTicket(ticket, true);
  }

  async listMyMessages(
    userId: string,
    ticketId: string,
  ): Promise<TicketMessageResponse[]> {
    const ticket = await this.findOwnedTicket(userId, ticketId);
    return ticket.messages.map((m) => this.toMessage(m, ticket));
  }

  async addUserMessage(
    user: AuthUser,
    ticketId: string,
    dto: AddSupportMessageDto,
    authorization?: string,
  ): Promise<TicketMessageResponse> {
    const ticket = await this.findOwnedTicket(user.userId, ticketId);
    this.ensureNotClosed(ticket);

    const senderName =
      ticket.userName ?? (await this.userClient.getDisplayName(authorization));
    const message = await this.repo.addMessage(ticket.id, {
      senderId: user.userId,
      senderName,
      senderRole: 'USER',
      content: dto.content,
    });

    await this.publish('support.message.created', {
      ticketId: ticket.id,
      messageId: message.id,
      senderId: user.userId,
      senderRole: 'USER',
      assignedTo: ticket.assignedTo,
    });

    return this.toMessage(message, ticket);
  }

  // ─── Staff-facing ─────────────────────────────────────────────

  async listTickets(
    staff: AuthUser,
    query: ListTicketsQueryDto,
  ): Promise<PaginatedTickets> {
    const where: Prisma.SupportTicketWhereInput = {};
    if (query.status?.length) where.status = { in: query.status };
    if (query.priority?.length) where.priority = { in: query.priority };
    if (query.userId) where.userId = query.userId;

    if (query.assignedTo) {
      const assigned = query.assignedTo.toLowerCase();
      if (assigned === 'unassigned') where.assignedTo = null;
      else if (assigned === 'me') where.assignedTo = staff.userId;
      else if (UUID_RE.test(query.assignedTo)) where.assignedTo = query.assignedTo;
      else throw new BadRequestException('assignedTo must be a UUID, "me" or "unassigned"');
    }

    if (query.search) {
      const or: Prisma.SupportTicketWhereInput[] = [
        { subject: { contains: query.search, mode: 'insensitive' } },
        { userName: { contains: query.search, mode: 'insensitive' } },
      ];
      if (UUID_RE.test(query.search)) {
        or.push({ id: query.search }, { userId: query.search }, { bookingId: query.search });
      }
      where.OR = or;
    }

    const field = SORTABLE_FIELDS[query.sortField ?? ''] ?? 'createdAt';
    const dir = query.sortDir ?? 'desc';
    const orderBy: Prisma.SupportTicketOrderByWithRelationInput[] = [
      { [field]: dir },
    ];
    if (field !== 'createdAt') orderBy.push({ createdAt: 'desc' });

    return this.paginate(where, orderBy, query.page, query.limit);
  }

  async getTicket(ticketId: string): Promise<TicketResponse> {
    const ticket = await this.findTicket(ticketId);
    return this.toTicket(ticket, true);
  }

  async listMessages(ticketId: string): Promise<TicketMessageResponse[]> {
    const ticket = await this.findTicket(ticketId);
    return ticket.messages.map((m) => this.toMessage(m, ticket));
  }

  /**
   * Staff reply. The first staff reply on an OPEN ticket moves it to
   * IN_REVIEW and, if nobody is assigned yet, assigns it to the replier.
   */
  async addStaffMessage(
    staff: AuthUser,
    ticketId: string,
    dto: AddSupportMessageDto,
    authorization?: string,
  ): Promise<TicketMessageResponse> {
    const ticket = await this.findTicket(ticketId);
    this.ensureNotClosed(ticket);

    const senderName = await this.userClient.getDisplayName(authorization);
    const changes: Prisma.SupportTicketUpdateInput = {};
    if (ticket.status === 'OPEN') changes.status = 'IN_REVIEW';
    if (!ticket.assignedTo) changes.assignedTo = staff.userId;

    const message = await this.repo.addMessage(
      ticket.id,
      {
        senderId: staff.userId,
        senderName,
        senderRole: 'ADMIN',
        content: dto.content,
      },
      changes,
    );

    await this.publish('support.message.created', {
      ticketId: ticket.id,
      messageId: message.id,
      senderId: staff.userId,
      senderRole: 'ADMIN',
      userId: ticket.userId,
    });

    return this.toMessage(message, ticket);
  }

  async updateTicket(
    staff: AuthUser,
    ticketId: string,
    dto: UpdateSupportTicketDto,
  ): Promise<TicketResponse> {
    if (
      dto.status === undefined &&
      dto.priority === undefined &&
      dto.assignedTo === undefined
    ) {
      throw new BadRequestException(
        'At least one of status, priority or assignedTo is required',
      );
    }

    const ticket = await this.findTicket(ticketId);
    const data: Prisma.SupportTicketUpdateInput = {};

    if (dto.status !== undefined && dto.status !== ticket.status) {
      data.status = dto.status;
      data.closedAt = dto.status === 'CLOSED' ? new Date() : null;
    }
    if (dto.priority !== undefined) data.priority = dto.priority;
    if (dto.assignedTo !== undefined) data.assignedTo = dto.assignedTo;

    const updated = await this.repo.updateTicket(ticket.id, data);

    await this.publish('support.ticket.updated', {
      ticketId: updated.id,
      userId: updated.userId,
      updatedBy: staff.userId,
      previousStatus: ticket.status,
      status: updated.status,
      priority: updated.priority,
      assignedTo: updated.assignedTo,
    });

    return this.toTicket(updated, false);
  }

  // ─── Helpers ──────────────────────────────────────────────────

  private async paginate(
    where: Prisma.SupportTicketWhereInput,
    orderBy: Prisma.SupportTicketOrderByWithRelationInput[],
    page = 1,
    limit = DEFAULT_LIMIT,
  ): Promise<PaginatedTickets> {
    const { data, total } = await this.repo.findTickets({
      where,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      data: data.map((t) => this.toTicket(t, false)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  private async findTicket(ticketId: string): Promise<TicketWithMessages> {
    const ticket = await this.repo.findTicketById(ticketId);
    if (!ticket) throw new NotFoundException('Support ticket not found');
    return ticket;
  }

  /** Users only see their own tickets; others' tickets look like 404. */
  private async findOwnedTicket(
    userId: string,
    ticketId: string,
  ): Promise<TicketWithMessages> {
    const ticket = await this.repo.findTicketById(ticketId);
    if (!ticket || ticket.userId !== userId) {
      throw new NotFoundException('Support ticket not found');
    }
    return ticket;
  }

  private ensureNotClosed(ticket: { status: string }): void {
    if (ticket.status === 'CLOSED') {
      throw new ConflictException('Ticket is closed');
    }
  }

  private async publish(routingKey: string, payload: Record<string, unknown>) {
    try {
      await this.rabbitmq.publish(routingKey, payload);
    } catch (error) {
      this.logger.error(`Failed to publish ${routingKey}`, error as Error);
    }
  }

  private displayUserName(ticket: { userId: string; userName: string | null }) {
    return ticket.userName ?? `Usuario ${ticket.userId.slice(0, 8)}`;
  }

  private toMessage(
    m: MessageRow,
    ticket: { userId: string; userName: string | null },
  ): TicketMessageResponse {
    const role = m.senderRole === 'ADMIN' ? 'ADMIN' : 'USER';
    return {
      id: m.id,
      ticketId: m.ticketId,
      senderId: m.senderId,
      senderName:
        m.senderName ??
        (role === 'ADMIN' ? 'Soporte Ruky' : this.displayUserName(ticket)),
      senderRole: role,
      content: m.content,
      createdAt: m.createdAt.toISOString(),
    };
  }

  private toTicket(
    t: TicketWithCount | TicketWithMessages,
    includeMessages: boolean,
  ): TicketResponse {
    const res: TicketResponse = {
      id: t.id,
      userId: t.userId,
      userName: this.displayUserName(t),
      userRole: t.userRole,
      subject: t.subject,
      category: t.category,
      bookingId: t.bookingId,
      status: t.status as TicketStatus,
      priority: t.priority as TicketPriority,
      assignedTo: t.assignedTo,
      messageCount: t._count.messages,
      lastMessageAt: t.lastMessageAt?.toISOString() ?? null,
      closedAt: t.closedAt?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
    };
    if (includeMessages && 'messages' in t) {
      res.messages = t.messages.map((m) => this.toMessage(m, t));
    }
    return res;
  }
}
