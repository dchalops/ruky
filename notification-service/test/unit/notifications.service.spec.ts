import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import {
  NotificationsService,
  SendNotificationInput,
} from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { TemplateService } from '../../src/modules/templates/template.service';
import { QueueService } from '../../src/modules/queue/queue.service';
import { PUSH_SERVICE } from '../../src/infrastructure/push/push.interface';
import { SMS_SERVICE } from '../../src/infrastructure/sms/sms.interface';
import { EMAIL_SERVICE } from '../../src/infrastructure/email/email.interface';
import { MockPushService } from '../../src/infrastructure/push/mock-push.service';
import { MockSmsService } from '../../src/infrastructure/sms/mock-sms.service';
import { MockEmailService } from '../../src/infrastructure/email/mock-email.service';
import { DeviceTokensService } from '../../src/modules/devices/device-tokens.service';
import { InvalidDeviceTokenError } from '../../src/infrastructure/push/push.interface';

describe('NotificationsService', () => {
  let service: NotificationsService;
  let prisma: { notification: Record<string, jest.Mock>; userNotificationPreference: Record<string, jest.Mock> };
  let templateService: { render: jest.Mock; getChannelDefaults: jest.Mock; getTemplate: jest.Mock };
  let queueService: { enqueue: jest.Mock };
  let pushService: MockPushService;
  let smsService: MockSmsService;
  let emailService: MockEmailService;
  let deviceTokens: { findTokens: jest.Mock; removeInvalid: jest.Mock };

  beforeEach(async () => {
    prisma = {
      notification: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'notif-1' }),
        update: jest.fn().mockResolvedValue({}),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      userNotificationPreference: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    };

    templateService = {
      render: jest.fn().mockResolvedValue({
        title: 'Taxi asignado',
        body: 'Tu taxi asignado: ABC123, Juan, llega en 5 min',
      }),
      getChannelDefaults: jest.fn().mockResolvedValue(['PUSH', 'IN_APP']),
      getTemplate: jest.fn().mockResolvedValue({
        key: 'match.assigned',
        criticality: 'HIGH',
        channelDefaults: ['PUSH', 'IN_APP'],
      }),
    };

    queueService = {
      enqueue: jest.fn().mockResolvedValue(undefined),
    };

    pushService = new MockPushService();
    smsService = new MockSmsService();
    emailService = new MockEmailService();
    deviceTokens = {
      findTokens: jest.fn().mockResolvedValue([]),
      removeInvalid: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: PrismaService, useValue: prisma },
        { provide: RedisService, useValue: { exists: jest.fn().mockResolvedValue(false), set: jest.fn() } },
        { provide: TemplateService, useValue: templateService },
        { provide: QueueService, useValue: queueService },
        { provide: ConfigService, useValue: { get: jest.fn().mockReturnValue('+593999999999') } },
        { provide: PUSH_SERVICE, useValue: pushService },
        { provide: SMS_SERVICE, useValue: smsService },
        { provide: EMAIL_SERVICE, useValue: emailService },
        { provide: DeviceTokensService, useValue: deviceTokens },
      ],
    }).compile();

    service = module.get<NotificationsService>(NotificationsService);
  });

  describe('send', () => {
    const input: SendNotificationInput = {
      userId: 'user-1',
      templateKey: 'match.assigned',
      variables: {
        vehicle_plate: 'ABC123',
        driver_name: 'Juan',
        eta: '5',
      },
      idempotencyKey: 'match.assigned:trip-1',
    };

    it('should render template and enqueue per channel', async () => {
      await service.send(input);

      expect(templateService.render).toHaveBeenCalledWith(
        'match.assigned',
        'es',
        input.variables,
      );
      expect(queueService.enqueue).toHaveBeenCalledTimes(2); // PUSH + IN_APP
      expect(prisma.notification.create).toHaveBeenCalledTimes(2);
    });

    it('should skip if idempotency key already exists', async () => {
      prisma.notification.findFirst.mockResolvedValue({ id: 'existing' });

      await service.send(input);

      expect(prisma.notification.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            idempotencyKey: {
              in: expect.arrayContaining([`${input.idempotencyKey}:PUSH`]),
            },
          },
        }),
      );

      expect(templateService.render).not.toHaveBeenCalled();
      expect(queueService.enqueue).not.toHaveBeenCalled();
    });

    it('should respect user preferences (disabled channel)', async () => {
      prisma.userNotificationPreference.findMany.mockResolvedValue([
        { userId: 'user-1', category: 'TRANSACTIONAL', channel: 'PUSH', enabled: false },
      ]);

      await service.send(input);

      // Only IN_APP should be queued (PUSH disabled)
      expect(queueService.enqueue).toHaveBeenCalledTimes(1);
      expect(prisma.notification.create).toHaveBeenCalledTimes(1);
    });

    it('should use provided locale', async () => {
      await service.send({ ...input, locale: 'en' });

      expect(templateService.render).toHaveBeenCalledWith(
        'match.assigned',
        'en',
        input.variables,
      );
    });

    it('should map criticality to priority correctly', async () => {
      templateService.getTemplate.mockResolvedValue({
        key: 'payment.failed',
        criticality: 'CRITICAL',
        channelDefaults: ['PUSH'],
      });
      templateService.getChannelDefaults.mockResolvedValue(['PUSH']);

      await service.send({
        ...input,
        templateKey: 'payment.failed',
        channels: ['PUSH'],
      });

      expect(queueService.enqueue).toHaveBeenCalledWith(
        expect.objectContaining({ priority: 'high' }),
      );
    });
  });

  describe('dispatchToChannel', () => {
    it('should dispatch PUSH notification', async () => {
      await service.dispatchToChannel({
        notificationId: 'notif-1',
        channel: 'PUSH',
        title: 'Test',
        body: 'Test body',
        deviceToken: 'token-123',
      });

      expect(pushService.sentMessages).toHaveLength(1);
      expect(pushService.sentMessages[0].token).toBe('token-123');
    });

    it('should dispatch SMS notification', async () => {
      await service.dispatchToChannel({
        notificationId: 'notif-1',
        channel: 'SMS',
        title: 'Test',
        body: 'Test body',
        phone: '+593987654321',
      });

      expect(smsService.sentMessages).toHaveLength(1);
      expect(smsService.sentMessages[0].to).toBe('+593987654321');
    });

    it('should dispatch EMAIL notification', async () => {
      await service.dispatchToChannel({
        notificationId: 'notif-1',
        channel: 'EMAIL',
        title: 'Test',
        body: 'Test body',
        email: 'user@example.com',
      });

      expect(emailService.sentMessages).toHaveLength(1);
      expect(emailService.sentMessages[0].to).toBe('user@example.com');
    });

    it('should mark IN_APP notification as sent', async () => {
      await service.dispatchToChannel({
        notificationId: 'notif-1',
        channel: 'IN_APP',
        title: 'Test',
        body: 'Test body',
      });

      expect(prisma.notification.update).toHaveBeenCalledWith({
        where: { id: 'notif-1' },
        data: { sentAt: expect.any(Date) },
      });
    });
  });

  describe('getUserNotifications', () => {
    it('should return paginated notifications', async () => {
      const mockItems = [
        { id: '1', channel: 'IN_APP', title: 'Test', createdAt: new Date() },
      ];
      prisma.notification.findMany.mockResolvedValue(mockItems);
      prisma.notification.count.mockResolvedValue(1);

      const result = await service.getUserNotifications('user-1', {
        limit: 20,
      });

      expect(result.items).toHaveLength(1);
      expect(result.total).toBe(1);
      expect(result.nextCursor).toBeNull();
    });
  });

  describe('markAsRead', () => {
    it('should update notification readAt', async () => {
      await service.markAsRead('notif-1', 'user-1');

      expect(prisma.notification.updateMany).toHaveBeenCalledWith({
        where: { id: 'notif-1', userId: 'user-1' },
        data: { readAt: expect.any(Date) },
      });
    });
  });

  describe('push token resolution', () => {
    const job = {
      notificationId: 'notif-1',
      userId: '11111111-1111-4111-8111-111111111111',
      channel: 'PUSH',
      title: 'T',
      body: 'B',
    };

    it('sends to every registered token of the user', async () => {
      deviceTokens.findTokens.mockResolvedValue(['tok-aaaaaaaaaa', 'tok-bbbbbbbbbb']);
      await service.dispatchToChannel(job);
      expect(deviceTokens.findTokens).toHaveBeenCalledWith(job.userId);
      expect(pushService.sentMessages.map((m) => m.token)).toEqual([
        'tok-aaaaaaaaaa',
        'tok-bbbbbbbbbb',
      ]);
      expect(prisma.notification.update).toHaveBeenCalled();
    });

    it('does not mark as sent when the user has no device', async () => {
      await service.dispatchToChannel(job);
      expect(pushService.sentMessages).toHaveLength(0);
      expect(prisma.notification.update).not.toHaveBeenCalled();
    });

    it('prunes tokens reported invalid by FCM', async () => {
      deviceTokens.findTokens.mockResolvedValue(['bad-token-123', 'good-token-12']);
      const original = pushService.sendPush.bind(pushService);
      jest.spyOn(pushService, 'sendPush').mockImplementation(async (token, ...rest) => {
        if (token === 'bad-token-123') throw new InvalidDeviceTokenError(token);
        return original(token, ...rest);
      });
      await service.dispatchToChannel(job);
      expect(deviceTokens.removeInvalid).toHaveBeenCalledWith('bad-token-123');
      expect(prisma.notification.update).toHaveBeenCalled();
    });
  });

  describe('preferences', () => {
    beforeEach(() => {
      (prisma as any).userNotificationPreference.upsert = jest.fn().mockResolvedValue({});
      (prisma as any).$transaction = jest.fn().mockResolvedValue([]);
    });

    it('returns every category/channel with defaults and locks', async () => {
      prisma.userNotificationPreference.findMany.mockResolvedValue([
        { userId: 'u', category: 'TRANSACTIONAL', channel: 'EMAIL', enabled: false },
      ]);
      const prefs = await service.getPreferences('u');
      expect(prefs).toContainEqual({ category: 'TRANSACTIONAL', channel: 'EMAIL', enabled: false, isLocked: false });
      expect(prefs).toContainEqual({ category: 'TRANSACTIONAL', channel: 'PUSH', enabled: true, isLocked: false });
      expect(prefs).toContainEqual({ category: 'SECURITY', channel: 'SMS', enabled: true, isLocked: true });
      expect(prefs).toContainEqual({ category: 'MARKETING', channel: 'PUSH', enabled: false, isLocked: false });
    });

    it('rejects changes to locked categories', async () => {
      await expect(
        service.updatePreferences('u', [{ category: 'SECURITY', channel: 'PUSH', enabled: false }]),
      ).rejects.toThrow();
    });

    it('never filters the IN_APP inbox', async () => {
      prisma.userNotificationPreference.findMany.mockResolvedValue([
        { userId: 'u', category: 'TRANSACTIONAL', channel: 'PUSH', enabled: false },
      ]);
      await service.send({ userId: 'u', templateKey: 'match.assigned', variables: {} });
      expect(queueService.enqueue).toHaveBeenCalledTimes(1);
      expect(queueService.enqueue).toHaveBeenCalledWith(expect.objectContaining({ channel: 'IN_APP' }));
    });
  });

  describe('listInbox', () => {
    it('maps rows to the app shape and pages by id cursor', async () => {
      const now = new Date();
      const rows = [
        { id: 'a', channel: 'IN_APP', templateKey: 'booking.cancelled', title: 't', body: 'b', data: { booking_id: 'bk-1' }, readAt: null, sentAt: null, createdAt: now },
        { id: 'b', channel: 'IN_APP', templateKey: 'payment.failed', title: 't', body: 'b', data: {}, readAt: now, sentAt: now, createdAt: now },
      ];
      prisma.notification.findMany.mockResolvedValue(rows);
      prisma.notification.count.mockResolvedValue(5);

      const res = await service.listInbox('u', { limit: 1 });

      expect(res.data).toHaveLength(1);
      expect(res.data[0]).toMatchObject({ id: 'a', isRead: false, route: '/trips/bk-1' });
      expect(res.hasMore).toBe(true);
      expect(res.nextCursor).toBe('a');
    });
  });
});
