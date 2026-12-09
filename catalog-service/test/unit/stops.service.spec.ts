import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { HttpException } from '@nestjs/common';
import { StopsService } from '../../src/modules/stops/stops.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { PostgisService } from '../../src/infrastructure/postgis/postgis.service';
import { CacheService } from '../../src/infrastructure/redis/cache.service';

describe('StopsService', () => {
  let service: StopsService;
  let prisma: Record<string, Record<string, jest.Mock>>;
  let postgis: jest.Mocked<PostgisService>;

  beforeEach(async () => {
    prisma = {
      stop: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        delete: jest.fn(),
      },
      route: { findUnique: jest.fn() },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StopsService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: PostgisService,
          useValue: { validateStopProximity: jest.fn() },
        },
        {
          provide: CacheService,
          useValue: {
            getOrSet: jest.fn((_k: string, _t: number, fn: () => unknown) => fn()),
            invalidate: jest.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: jest.fn().mockReturnValue(600),
          },
        },
      ],
    }).compile();

    service = module.get(StopsService);
    postgis = module.get(PostgisService);
  });

  describe('create', () => {
    it('should validate stop is within 200m of polyline', async () => {
      prisma['route']['findUnique'].mockResolvedValue({ id: 'r1' });
      postgis.validateStopProximity.mockResolvedValue({ valid: true, distanceMeters: 50 });
      prisma['stop']['updateMany'].mockResolvedValue({ count: 0 });
      prisma['stop']['create'].mockResolvedValue({
        id: 's1', routeId: 'r1', name: 'Test', sequence: 1, lat: -0.22, lng: -78.51,
      });

      const result = await service.create('r1', {
        name: 'Test', sequence: 1, lat: -0.22, lng: -78.51,
      });

      expect(result.id).toBe('s1');
      expect(postgis.validateStopProximity).toHaveBeenCalledWith('r1', -0.22, -78.51, 200);
    });

    it('should reject stop > 200m from polyline', async () => {
      prisma['route']['findUnique'].mockResolvedValue({ id: 'r1' });
      postgis.validateStopProximity.mockResolvedValue({ valid: false, distanceMeters: 350 });

      await expect(
        service.create('r1', { name: 'Far stop', sequence: 1, lat: 0, lng: 0 }),
      ).rejects.toThrow(HttpException);
    });

    it('should reorder subsequent stops on insert', async () => {
      prisma['route']['findUnique'].mockResolvedValue({ id: 'r1' });
      postgis.validateStopProximity.mockResolvedValue({ valid: true, distanceMeters: 10 });
      prisma['stop']['updateMany'].mockResolvedValue({ count: 2 });
      prisma['stop']['create'].mockResolvedValue({
        id: 's-new', routeId: 'r1', name: 'Mid', sequence: 2, lat: -0.22, lng: -78.51,
      });

      await service.create('r1', { name: 'Mid', sequence: 2, lat: -0.22, lng: -78.51 });

      expect(prisma['stop']['updateMany']).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { routeId: 'r1', sequence: { gte: 2 } },
          data: { sequence: { increment: 1 } },
        }),
      );
    });
  });
});
