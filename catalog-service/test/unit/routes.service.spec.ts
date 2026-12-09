import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { HttpException } from '@nestjs/common';
import { RoutesService } from '../../src/modules/routes/routes.service';
import { RoutesRepository } from '../../src/modules/routes/routes.repository';
import { PostgisService } from '../../src/infrastructure/postgis/postgis.service';
import { CacheService } from '../../src/infrastructure/redis/cache.service';
import { RabbitMQService } from '../../src/infrastructure/rabbitmq/rabbitmq.service';

describe('RoutesService', () => {
  let service: RoutesService;
  let repo: jest.Mocked<RoutesRepository>;
  let postgis: jest.Mocked<PostgisService>;
  let cache: jest.Mocked<CacheService>;
  let rabbitmq: jest.Mocked<RabbitMQService>;

  // Typed loosely: Prisma payload types vary with the include used by each repo method.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mockRoute: any = {
    id: 'route-1',
    name: 'Centro-Norte',
    shortName: 'CN',
    pricePerSeat: '0.75',
    _count: { stops: 3 },
    description: 'Test route',
    originName: 'Plaza Grande',
    destinationName: 'La Carolina',
    distanceKm: 6.4,
    estimatedDurationMin: 25,
    categoryId: null,
    category: null,
    status: 'ACTIVE',
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RoutesService,
        {
          provide: RoutesRepository,
          useValue: {
            create: jest.fn(),
            findById: jest.fn(),
            findByIdWithStops: jest.fn(),
            findMany: jest.fn(),
            findByIds: jest.fn(),
            update: jest.fn(),
            delete: jest.fn(),
          },
        },
        {
          provide: PostgisService,
          useValue: {
            findRoutesNearPoint: jest.fn(),
            findActiveRoutesNear: jest.fn(),
            getPolyline: jest.fn(),
            upsertPolyline: jest.fn(),
            validateStopProximity: jest.fn(),
          },
        },
        {
          provide: CacheService,
          useValue: {
            getOrSet: jest.fn((_key: string, _ttl: number, factory: () => unknown) => factory()),
            invalidate: jest.fn(),
            hashParams: jest.fn().mockReturnValue('abc123'),
          },
        },
        {
          provide: RabbitMQService,
          useValue: { publish: jest.fn() },
        },
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: jest.fn((key: string) => {
              const map: Record<string, number> = {
                CACHE_ROUTES_LIST_TTL: 60,
                CACHE_ROUTE_DETAIL_TTL: 300,
              };
              return map[key];
            }),
          },
        },
      ],
    }).compile();

    service = module.get(RoutesService);
    repo = module.get(RoutesRepository);
    postgis = module.get(PostgisService);
    cache = module.get(CacheService);
    rabbitmq = module.get(RabbitMQService);
  });

  describe('search', () => {
    it('should return paginated routes', async () => {
      repo.findMany.mockResolvedValue({ data: [mockRoute], total: 1 });

      const result = await service.search({ page: 1, perPage: 20 });

      expect(result.data).toHaveLength(1);
      expect(result.meta.total).toBe(1);
      expect(result.data[0]).toMatchObject({
        shortName: 'CN',
        pricePerSeat: 0.75,
        stopsCount: 3,
        status: 'ACTIVE',
        active: true,
      });
    });

    it('should use PostGIS for geo search', async () => {
      postgis.findRoutesNearPoint.mockResolvedValue(['route-1']);
      repo.findMany.mockResolvedValue({ data: [mockRoute], total: 1 });

      const result = await service.search({ lat: -0.22, lng: -78.51, radiusKm: 2 });

      expect(postgis.findRoutesNearPoint).toHaveBeenCalledWith(-0.22, -78.51, 2000);
      expect(result.data).toHaveLength(1);
    });

    it('should return empty when no routes near point', async () => {
      postgis.findRoutesNearPoint.mockResolvedValue([]);

      const result = await service.search({ lat: 0, lng: 0 });

      expect(result.data).toHaveLength(0);
    });
  });

  describe('getById', () => {
    it('should return route with polyline and ordered stops', async () => {
      repo.findByIdWithStops.mockResolvedValue({
        ...mockRoute,
        stops: [
          { id: 's1', routeId: 'route-1', name: 'Plaza Grande', sequence: 1, lat: -0.22, lng: -78.51, address: 'Centro' },
          { id: 's2', routeId: 'route-1', name: 'La Carolina', sequence: 2, lat: -0.18, lng: -78.48, address: null },
        ],
      });
      postgis.getPolyline.mockResolvedValue({
        polylineEncoded: '~d|cA~pfsM...',
        waypoints: [{ lat: -0.22, lng: -78.51 }],
      });

      const result = await service.getById('route-1');

      expect(result.id).toBe('route-1');
      expect(result.polyline).toBe('~d|cA~pfsM...');
      expect(result.stops).toHaveLength(2);
      expect(result.stops[0]).toMatchObject({ id: 's1', sequence: 1, order: 1, stopOrder: 1, address: 'Centro' });
    });

    it('should throw ROUTE_NOT_FOUND', async () => {
      repo.findByIdWithStops.mockResolvedValue(null);

      await expect(service.getById('nonexistent')).rejects.toThrow(HttpException);
    });
  });

  describe('nearby', () => {
    it('should return ACTIVE routes ordered by PostGIS distance with distanceMeters', async () => {
      postgis.findActiveRoutesNear.mockResolvedValue([
        { routeId: 'route-2', distanceMeters: 120 },
        { routeId: 'route-1', distanceMeters: 800 },
      ]);
      repo.findByIds.mockResolvedValue([mockRoute, { ...mockRoute, id: 'route-2', name: 'Sur' }]);

      const result = await service.nearby({ lat: -0.1807, lng: -78.4678, radiusKm: 15 });

      expect(postgis.findActiveRoutesNear).toHaveBeenCalledWith(-0.1807, -78.4678, 15000, 20);
      expect(result.data.map((r) => r.id)).toEqual(['route-2', 'route-1']);
      expect(result.data[0].distanceMeters).toBe(120);
    });

    it('should default to a 5 km radius and return empty data when nothing is near', async () => {
      postgis.findActiveRoutesNear.mockResolvedValue([]);

      const result = await service.nearby({ lat: 0, lng: 0 });

      expect(postgis.findActiveRoutesNear).toHaveBeenCalledWith(0, 0, 5000, 20);
      expect(result.data).toEqual([]);
      expect(repo.findByIds).not.toHaveBeenCalled();
    });
  });

  describe('textSearch', () => {
    it('should search ACTIVE routes across names, endpoints and stop names', async () => {
      repo.findMany.mockResolvedValue({ data: [mockRoute], total: 1 });

      const result = await service.textSearch({ q: ' carolina ' });

      const where = repo.findMany.mock.calls[0][0].where as Record<string, unknown>;
      expect(where['status']).toBe('ACTIVE');
      expect(where['OR']).toEqual(
        expect.arrayContaining([
          { name: { contains: 'carolina', mode: 'insensitive' } },
          { stops: { some: { name: { contains: 'carolina', mode: 'insensitive' } } } },
        ]),
      );
      expect(result.data).toHaveLength(1);
      expect(result.meta).toEqual({ total: 1, page: 1, perPage: 20, totalPages: 1 });
    });
  });

  describe('update', () => {
    it('should persist shortName and pricePerSeat', async () => {
      repo.findById.mockResolvedValue(mockRoute);
      repo.update.mockResolvedValue(mockRoute);

      await service.update('route-1', { shortName: 'CNX', pricePerSeat: 0.5 });

      expect(repo.update).toHaveBeenCalledWith('route-1', { shortName: 'CNX', pricePerSeat: 0.5 });
    });
  });

  describe('create', () => {
    it('should create route and publish event', async () => {
      repo.create.mockResolvedValue(mockRoute);
      postgis.upsertPolyline.mockResolvedValue(undefined);
      cache.invalidate.mockResolvedValue(undefined);

      const result = await service.create({
        name: 'Centro-Norte',
        originName: 'Plaza Grande',
        destinationName: 'La Carolina',
        waypoints: [{ lat: -0.22, lng: -78.51 }, { lat: -0.18, lng: -78.48 }],
      });

      expect(result.id).toBe('route-1');
      expect(rabbitmq.publish).toHaveBeenCalledWith('route.created', expect.any(Object));
    });
  });

  describe('delete', () => {
    it('should delete and publish event', async () => {
      repo.findById.mockResolvedValue(mockRoute);
      repo.delete.mockResolvedValue(undefined as never);

      await service.delete('route-1');

      expect(rabbitmq.publish).toHaveBeenCalledWith('route.deleted', { routeId: 'route-1' });
    });
  });
});
