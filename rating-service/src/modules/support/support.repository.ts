import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

const withMessageCount = {
  _count: { select: { messages: true } },
} satisfies Prisma.SupportTicketInclude;

export type TicketWithCount = Prisma.SupportTicketGetPayload<{
  include: typeof withMessageCount;
}>;

export type TicketWithMessages = Prisma.SupportTicketGetPayload<{
  include: { messages: true; _count: { select: { messages: true } } };
}>;

@Injectable()
export class SupportRepository {
  constructor(private readonly prisma: PrismaService) {}

  async createTicket(
    data: Prisma.SupportTicketCreateInput,
  ): Promise<TicketWithMessages> {
    return this.prisma.supportTicket.create({
      data,
      include: {
        messages: { orderBy: { createdAt: 'asc' } },
        ...withMessageCount,
      },
    });
  }

  async findTickets(params: {
    where: Prisma.SupportTicketWhereInput;
    orderBy: Prisma.SupportTicketOrderByWithRelationInput[];
    skip: number;
    take: number;
  }): Promise<{ data: TicketWithCount[]; total: number }> {
    const [data, total] = await this.prisma.$transaction([
      this.prisma.supportTicket.findMany({
        where: params.where,
        orderBy: params.orderBy,
        skip: params.skip,
        take: params.take,
        include: withMessageCount,
      }),
      this.prisma.supportTicket.count({ where: params.where }),
    ]);
    return { data, total };
  }

  async findTicketById(id: string): Promise<TicketWithMessages | null> {
    return this.prisma.supportTicket.findUnique({
      where: { id },
      include: {
        messages: { orderBy: { createdAt: 'asc' } },
        ...withMessageCount,
      },
    });
  }

  async findMessages(ticketId: string) {
    return this.prisma.supportTicketMessage.findMany({
      where: { ticketId },
      orderBy: { createdAt: 'asc' },
    });
  }

  /**
   * Inserts a message and bumps the ticket's lastMessageAt (plus any extra
   * ticket changes, e.g. an automatic status transition) atomically.
   */
  async addMessage(
    ticketId: string,
    message: Omit<Prisma.SupportTicketMessageUncheckedCreateInput, 'ticketId'>,
    ticketChanges: Prisma.SupportTicketUpdateInput = {},
  ) {
    const now = new Date();
    const [created] = await this.prisma.$transaction([
      this.prisma.supportTicketMessage.create({
        data: { ...message, ticketId, createdAt: now },
      }),
      this.prisma.supportTicket.update({
        where: { id: ticketId },
        data: { ...ticketChanges, lastMessageAt: now },
      }),
    ]);
    return created;
  }

  async updateTicket(
    id: string,
    data: Prisma.SupportTicketUpdateInput,
  ): Promise<TicketWithCount> {
    return this.prisma.supportTicket.update({
      where: { id },
      data,
      include: withMessageCount,
    });
  }
}
