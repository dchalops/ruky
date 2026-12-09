import { BroadcastsService } from '../../src/modules/broadcasts/broadcasts.module';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';

describe('BroadcastsService', () => {
  const setup = (failFor?: string) => {
    const prisma = {
      broadcast: {
        create: jest.fn(async ({ data }: any) => ({ id: 'b1', ...data })),
        update: jest.fn(async () => ({})),
        findMany: jest.fn(async () => []),
      },
    };
    const notifications = {
      send: jest.fn(async ({ userId }: any) => {
        if (userId === failFor) throw new Error('push down');
      }),
    };
    return { prisma, notifications, svc: new BroadcastsService(prisma as any, notifications as any) };
  };

  it('stores the announcement once per distinct recipient and sends it to each', async () => {
    const { prisma, notifications, svc } = setup();
    const b = await svc.create(
      { title: ' Aviso ', message: 'Hoy no hay servicio', audience: 'ALL', userIds: [U1, U2, U1.toUpperCase()] },
      'admin-1',
    );
    expect(b).toMatchObject({ title: 'Aviso', recipients: 2, createdBy: 'admin-1' });
    await new Promise((r) => setImmediate(r));
    await svc.deliver('b1', 'Aviso', 'Hoy no hay servicio', [U1, U2]);
    expect(notifications.send).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: U1,
        templateKey: 'admin.announcement',
        variables: { title: 'Aviso', message: 'Hoy no hay servicio' },
        idempotencyKey: `broadcast:b1:${U1}`,
      }),
    );
    expect(prisma.broadcast.update).toHaveBeenLastCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ sent: 2, finishedAt: expect.any(Date) }) }),
    );
  });

  it('one failing recipient does not stop the rest', async () => {
    const { notifications, svc } = setup(U1);
    const sent = await svc.deliver('b1', 'T', 'M', [U1, U2]);
    expect(sent).toBe(1);
    expect(notifications.send).toHaveBeenCalledTimes(2);
  });
});
