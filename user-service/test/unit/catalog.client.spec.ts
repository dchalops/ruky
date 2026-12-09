import { createHmac } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { CatalogClient } from '../../src/clients/catalog.client';
import { getServiceToken } from '../../src/common/auth/service-token';

const SECRET = 's'.repeat(40);
const config = {
  get: (k: string) => (k === 'CATALOG_SERVICE_URL' ? 'http://catalog:3003' : undefined),
  getOrThrow: () => SECRET,
} as unknown as ConfigService;

const vehicle = {
  id: 'v1', vehicleId: 'v1', driverId: 'd1', plate: 'PBA-1234', brand: 'Toyota', model: 'Corolla',
  year: 2022, color: 'Blanco', capacity: 4, categoryId: 'c1', status: 'ACTIVE', photoUrl: null,
  soatExpiresAt: null, rtmExpiresAt: null,
};

describe('CatalogClient', () => {
  const realFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock as never;
  });
  afterAll(() => {
    global.fetch = realFetch;
  });

  const respond = (status: number, body: unknown = {}) =>
    fetchMock.mockResolvedValueOnce({ status, ok: status < 300, json: async () => body });

  it('getMyVehicle forwards the driver token to /vehicles/me', async () => {
    respond(200, vehicle);
    const v = await new CatalogClient(config).getMyVehicle('driver-jwt');
    expect(v?.plate).toBe('PBA-1234');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://catalog:3003/api/v1/vehicles/me');
    expect(init.headers.Authorization).toBe('Bearer driver-jwt');
  });

  it('getVehicleByDriver uses a SERVICE token and maps 404 to null', async () => {
    respond(404);
    const v = await new CatalogClient(config).getVehicleByDriver('d1');
    expect(v).toBeNull();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://catalog:3003/api/v1/vehicles/by-driver/d1');
    const [h, p, sig] = init.headers.Authorization.slice(7).split('.');
    expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toMatchObject({ sub: 'user-service', role: 'SERVICE' });
    expect(createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url')).toBe(sig);
  });

  it('throws on other errors', async () => {
    respond(500);
    await expect(new CatalogClient(config).getVehicleByDriver('d1')).rejects.toThrow('500');
  });

  it('service token is short-lived and cached', () => {
    const now = 1_800_000_000;
    const t = getServiceToken(SECRET, now);
    const payload = JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());
    expect(payload.exp - payload.iat).toBe(60);
    expect(getServiceToken(SECRET, now + 30)).toBe(t);
    expect(getServiceToken(SECRET, now + 55)).not.toBe(t);
  });
});
