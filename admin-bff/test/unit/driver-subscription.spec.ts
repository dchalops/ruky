import { HttpException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ROLES_KEY } from '../../src/common/decorators/roles.decorator';
import { DriversController } from '../../src/modules/drivers/drivers.controller';

const DRIVER = 'd0000000-0000-4000-8000-000000000001';
const AUTH = 'Bearer admin-jwt';

describe('DriversController subscription & block', () => {
  const config = {
    getOrThrow: (key: string) => (key === 'USER_SERVICE_URL' ? 'http://user:3002' : 'http://auth:3001'),
  } as unknown as ConfigService;
  const controller = new DriversController(config, {} as any);
  const req = { headers: { authorization: AUTH } };
  const view = { driverId: DRIVER, access: { enabled: true, reason: null, message: null } };

  let fetchMock: jest.Mock;
  beforeEach(() => {
    fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify(view) });
    (global as any).fetch = fetchMock;
  });

  const lastCall = () => {
    const [url, init] = fetchMock.mock.calls[0];
    return { url: String(url), method: init.method, auth: init.headers.Authorization, body: init.body };
  };

  it('forwards GET subscription with the caller token', async () => {
    await expect(controller.subscription(DRIVER, req)).resolves.toEqual(view);
    expect(lastCall()).toEqual({
      url: `http://user:3002/api/v1/users/drivers/${DRIVER}/subscription`,
      method: 'GET',
      auth: AUTH,
      body: undefined,
    });
  });

  it('forwards POST payments with the JSON body', async () => {
    const body = { months: 2, method: 'CASH', note: 'Pago en oficina' };
    await controller.recordSubscriptionPayment(DRIVER, body, req);
    expect(lastCall()).toMatchObject({
      url: `http://user:3002/api/v1/users/drivers/${DRIVER}/subscription/payments`,
      method: 'POST',
      auth: AUTH,
      body: JSON.stringify(body),
    });
  });

  it('forwards PUT and DELETE block', async () => {
    const body = { reason: 'PAYMENT_PENDING', message: 'Cuenta bloqueada por falta de pago' };
    await controller.block(DRIVER, body, req);
    expect(lastCall()).toMatchObject({ url: expect.stringContaining('/block'), method: 'PUT', body: JSON.stringify(body) });

    fetchMock.mockClear();
    await controller.unblock(DRIVER, req);
    expect(lastCall()).toMatchObject({ url: expect.stringContaining(`/drivers/${DRIVER}/block`), method: 'DELETE', body: undefined });
  });

  it('re-throws upstream RFC7807 problems untouched', async () => {
    const problem = { type: 'VALIDATION_ERROR', title: 'Bad Request', status: 400, detail: 'months must be 1..12' };
    fetchMock.mockResolvedValue({ ok: false, status: 400, text: async () => JSON.stringify(problem) });
    const error = (await controller
      .recordSubscriptionPayment(DRIVER, { months: 20 }, req)
      .catch((e: unknown) => e)) as HttpException;
    expect(error).toBeInstanceOf(HttpException);
    expect(error.getStatus()).toBe(400);
    expect(error.getResponse()).toEqual(problem);
  });

  it('lets SUPPORT read but only ADMIN/SUPER_ADMIN mutate', () => {
    const roles = (method: keyof DriversController) =>
      Reflect.getMetadata(ROLES_KEY, DriversController.prototype[method] as object);
    expect(roles('subscription')).toEqual(['ADMIN', 'SUPER_ADMIN', 'SUPPORT']);
    for (const m of ['recordSubscriptionPayment', 'block', 'unblock'] as const) {
      expect(roles(m)).toEqual(['ADMIN', 'SUPER_ADMIN']);
    }
  });
});
