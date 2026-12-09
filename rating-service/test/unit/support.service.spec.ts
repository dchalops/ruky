import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { SupportService } from '../../src/modules/support/support.service';
import { SupportRepository } from '../../src/modules/support/support.repository';
import { UserClient } from '../../src/clients/user.client';
import { RabbitMQService } from '../../src/infrastructure/rabbitmq/rabbitmq.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const STAFF_ID = '33333333-3333-4333-8333-333333333333';
const TICKET_ID = '44444444-4444-4444-8444-444444444444';

const created = new Date('2026-01-01T10:00:00Z');

function makeTicket(overrides: Record<string, unknown> = {}) {
  return {
    id: TICKET_ID,
    userId: USER_ID,
    userName: 'Ana Pérez',
    userRole: 'CLIENT',
    subject: 'No llegó el conductor',
    category: null,
    bookingId: null,
    status: 'OPEN',
    priority: 'MEDIUM',
    assignedTo: null,
    closedAt: null,
    lastMessageAt: created,
    createdAt: created,
    updatedAt: created,
    messages: [
      {
        id: 'm1',
        ticketId: TICKET_ID,
        senderId: USER_ID,
        senderName: 'Ana Pérez',
        senderRole: 'USER',
        content: 'Esperé 20 minutos',
        createdAt: created,
      },
    ],
    _count: { messages: 1 },
    ...overrides,
  };
}

describe('SupportService', () => {
  let service: SupportService;
  let repo: Record<string, jest.Mock>;
  let userClient: { getDisplayName: jest.Mock };
  let rabbitmq: { publish: jest.Mock };

  beforeEach(async () => {
    repo = {
      createTicket: jest.fn().mockResolvedValue(makeTicket()),
      findTickets: jest.fn().mockResolvedValue({ data: [makeTicket()], total: 41 }),
      findTicketById: jest.fn().mockResolvedValue(makeTicket()),
      findMessages: jest.fn(),
      addMessage: jest.fn().mockImplementation((ticketId, msg) =>
        Promise.resolve({ id: 'm2', ticketId, createdAt: created, ...msg }),
      ),
      updateTicket: jest.fn().mockImplementation((_id, data) =>
        Promise.resolve(makeTicket({ ...data })),
      ),
    };
    userClient = { getDisplayName: jest.fn().mockResolvedValue('Ana Pérez') };
    rabbitmq = { publish: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SupportService,
        { provide: SupportRepository, useValue: repo },
        { provide: UserClient, useValue: userClient },
        { provide: RabbitMQService, useValue: rabbitmq },
      ],
    }).compile();

    service = module.get(SupportService);
  });

  describe('createTicket', () => {
    it('creates the ticket with the body as first USER message', async () => {
      const res = await service.createTicket(
        { userId: USER_ID, role: 'CLIENT' },
        { subject: 'No llegó el conductor', body: '  Esperé 20 minutos ' },
        'Bearer t',
      );

      expect(userClient.getDisplayName).toHaveBeenCalledWith('Bearer t');
      const data = repo.createTicket.mock.calls[0][0];
      expect(data).toMatchObject({
        userId: USER_ID,
        userName: 'Ana Pérez',
        userRole: 'CLIENT',
        status: 'OPEN',
        priority: 'MEDIUM',
      });
      expect(data.messages.create).toMatchObject({
        senderRole: 'USER',
        content: 'Esperé 20 minutos',
      });
      expect(res.messages).toHaveLength(1);
      expect(res.createdAt).toBe(created.toISOString());
      expect(rabbitmq.publish).toHaveBeenCalledWith(
        'support.ticket.created',
        expect.objectContaining({ ticketId: TICKET_ID }),
      );
    });

    it('creates no message when the body is empty', async () => {
      await service.createTicket(
        { userId: USER_ID, role: 'CLIENT' },
        { subject: 'Hola', body: '' },
      );
      const data = repo.createTicket.mock.calls[0][0];
      expect(data.messages).toBeUndefined();
      expect(data.lastMessageAt).toBeNull();
    });

    it('still succeeds when the event bus fails', async () => {
      rabbitmq.publish.mockRejectedValue(new Error('down'));
      await expect(
        service.createTicket({ userId: USER_ID, role: 'CLIENT' }, { subject: 'x' }),
      ).resolves.toBeDefined();
    });
  });

  describe('user access', () => {
    it('lists only the caller tickets with pagination metadata', async () => {
      const res = await service.listMyTickets(USER_ID, { page: 2, limit: 20 });

      expect(repo.findTickets).toHaveBeenCalledWith(
        expect.objectContaining({ where: { userId: USER_ID }, skip: 20, take: 20 }),
      );
      expect(res).toMatchObject({ total: 41, page: 2, limit: 20, totalPages: 3 });
      expect(res.data[0].messageCount).toBe(1);
    });

    it("hides other users' tickets as 404", async () => {
      await expect(service.getMyTicket(OTHER_ID, TICKET_ID)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('rejects replies on CLOSED tickets', async () => {
      repo.findTicketById.mockResolvedValue(makeTicket({ status: 'CLOSED' }));
      await expect(
        service.addUserMessage({ userId: USER_ID, role: 'CLIENT' }, TICKET_ID, {
          content: 'hola?',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('adds a USER message reusing the ticket snapshot name', async () => {
      const msg = await service.addUserMessage(
        { userId: USER_ID, role: 'CLIENT' },
        TICKET_ID,
        { content: 'hola?' },
      );
      expect(userClient.getDisplayName).not.toHaveBeenCalled();
      expect(msg).toMatchObject({ senderRole: 'USER', senderName: 'Ana Pérez', content: 'hola?' });
    });
  });

  describe('staff access', () => {
    it('builds filters, search and sort for the admin list', async () => {
      await service.listTickets(
        { userId: STAFF_ID, role: 'SUPPORT' },
        {
          status: ['OPEN', 'IN_REVIEW'],
          priority: ['HIGH'],
          assignedTo: 'me',
          search: 'conductor',
          sortField: 'updatedAt',
          sortDir: 'asc',
        },
      );
      const args = repo.findTickets.mock.calls[0][0];
      expect(args.where).toMatchObject({
        status: { in: ['OPEN', 'IN_REVIEW'] },
        priority: { in: ['HIGH'] },
        assignedTo: STAFF_ID,
      });
      expect(args.where.OR).toHaveLength(2);
      expect(args.orderBy).toEqual([{ updatedAt: 'asc' }, { createdAt: 'desc' }]);
    });

    it('falls back to createdAt for unknown sort fields and supports unassigned', async () => {
      await service.listTickets(
        { userId: STAFF_ID, role: 'ADMIN' },
        { sortField: 'whatever', assignedTo: 'unassigned' },
      );
      const args = repo.findTickets.mock.calls[0][0];
      expect(args.orderBy).toEqual([{ createdAt: 'desc' }]);
      expect(args.where.assignedTo).toBeNull();
    });

    it('rejects an invalid assignedTo filter', async () => {
      await expect(
        service.listTickets({ userId: STAFF_ID, role: 'ADMIN' }, { assignedTo: 'bob' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('first staff reply moves OPEN → IN_REVIEW and self-assigns', async () => {
      userClient.getDisplayName.mockResolvedValue('Agente Soporte');
      const msg = await service.addStaffMessage(
        { userId: STAFF_ID, role: 'SUPPORT' },
        TICKET_ID,
        { content: 'Revisando' },
        'Bearer s',
      );
      expect(repo.addMessage).toHaveBeenCalledWith(
        TICKET_ID,
        expect.objectContaining({ senderRole: 'ADMIN', senderId: STAFF_ID }),
        { status: 'IN_REVIEW', assignedTo: STAFF_ID },
      );
      expect(msg.senderName).toBe('Agente Soporte');
    });

    it('closing a ticket sets closedAt; reopening clears it', async () => {
      await service.updateTicket({ userId: STAFF_ID, role: 'ADMIN' }, TICKET_ID, {
        status: 'CLOSED',
        priority: 'HIGH',
      });
      let data = repo.updateTicket.mock.calls[0][1];
      expect(data.status).toBe('CLOSED');
      expect(data.closedAt).toBeInstanceOf(Date);
      expect(data.priority).toBe('HIGH');

      repo.findTicketById.mockResolvedValue(makeTicket({ status: 'CLOSED' }));
      await service.updateTicket({ userId: STAFF_ID, role: 'ADMIN' }, TICKET_ID, {
        status: 'OPEN',
      });
      data = repo.updateTicket.mock.calls[1][1];
      expect(data).toEqual({ status: 'OPEN', closedAt: null });
    });

    it('supports unassigning with assignedTo=null', async () => {
      await service.updateTicket({ userId: STAFF_ID, role: 'ADMIN' }, TICKET_ID, {
        assignedTo: null,
      });
      expect(repo.updateTicket.mock.calls[0][1]).toEqual({ assignedTo: null });
    });

    it('rejects an empty update', async () => {
      await expect(
        service.updateTicket({ userId: STAFF_ID, role: 'ADMIN' }, TICKET_ID, {}),
      ).rejects.toThrow(BadRequestException);
    });

    it('returns 404 for unknown tickets', async () => {
      repo.findTicketById.mockResolvedValue(null);
      await expect(service.getTicket(TICKET_ID)).rejects.toThrow(NotFoundException);
    });
  });
});
