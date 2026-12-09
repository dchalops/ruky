import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import { RatingsService } from '../../src/modules/ratings/ratings.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../src/infrastructure/rabbitmq/rabbitmq.service';
import { BookingClient } from '../../src/clients/booking.client';

describe('RatingsService', () => {
  let service: RatingsService;
  let prisma: Record<string, Record<string, jest.Mock>>;
  let bookingClient: { getBooking: jest.Mock };
  let rabbitmq: { publish: jest.Mock };

  beforeEach(async () => {
    prisma = {
      rating: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: 'rating-1',
          bookingId: 'booking-1',
          fromUserId: 'user-1',
          toUserId: 'driver-1',
          roleRated: 'DRIVER',
          score: 5,
          comment: null,
          tipAmount: '1.5000',
          createdAt: new Date('2026-01-01T12:00:00Z'),
        }),
        findMany: jest.fn().mockResolvedValue([]),
        aggregate: jest.fn().mockResolvedValue({
          _avg: { score: 4.5 },
          _count: { score: 10 },
        }),
      },
    };

    bookingClient = {
      getBooking: jest.fn().mockResolvedValue({
        id: 'booking-1',
        status: 'COMPLETED',
        passengerId: 'user-1',
        driverId: 'driver-1',
      }),
    };

    rabbitmq = { publish: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RatingsService,
        { provide: PrismaService, useValue: prisma },
        { provide: RabbitMQService, useValue: rabbitmq },
        { provide: BookingClient, useValue: bookingClient },
      ],
    }).compile();

    service = module.get<RatingsService>(RatingsService);
  });

  describe('create', () => {
    const dto = {
      bookingId: 'booking-1',
      toUserId: 'driver-1',
      roleRated: 'DRIVER' as const,
      score: 5,
      comment: 'Great driver!',
    };

    it('should create a rating successfully', async () => {
      const result = await service.create('user-1', dto, 'Bearer token');

      expect(result.id).toBe('rating-1');
      expect(result.tipAmount).toBe(1.5);
      expect(result.createdAt).toBe('2026-01-01T12:00:00.000Z');
      expect(bookingClient.getBooking).toHaveBeenCalledWith('booking-1', 'Bearer token');
      expect(prisma.rating.create).toHaveBeenCalled();
      expect(rabbitmq.publish).toHaveBeenCalledWith(
        'rating.created',
        expect.objectContaining({ score: 5 }),
      );
    });

    it('should return 409 for duplicate rating', async () => {
      prisma.rating.findUnique.mockResolvedValue({ id: 'existing' });

      await expect(service.create('user-1', dto)).rejects.toThrow(
        ConflictException,
      );
    });

    it('should return 422 for score out of range', async () => {
      await expect(
        service.create('user-1', { ...dto, score: 0 }),
      ).rejects.toThrow(UnprocessableEntityException);

      await expect(
        service.create('user-1', { ...dto, score: 6 }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('should reject if booking is not COMPLETED', async () => {
      bookingClient.getBooking.mockResolvedValue({
        id: 'booking-1',
        status: 'IN_PROGRESS',
        passengerId: 'user-1',
        driverId: 'driver-1',
      });

      await expect(service.create('user-1', dto)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should reject if user is not a participant', async () => {
      await expect(service.create('stranger-id', dto)).rejects.toThrow(
        BadRequestException,
      );
    });

    it('should publish rating.created for the driver (user-service recomputes the average)', async () => {
      await service.create('user-1', dto);

      expect(rabbitmq.publish).toHaveBeenCalledWith(
        'rating.created',
        expect.objectContaining({
          ratingId: 'rating-1',
          toUserId: 'driver-1',
          roleRated: 'DRIVER',
          score: dto.score,
        }),
      );
    });

    it('should publish rating.created for the client when a driver rates', async () => {
      bookingClient.getBooking.mockResolvedValue({
        id: 'booking-1',
        status: 'COMPLETED',
        passengerId: 'user-1',
        driverId: 'driver-1',
      });

      await service.create('driver-1', {
        ...dto,
        toUserId: 'user-1',
        roleRated: 'CLIENT',
      });

      expect(rabbitmq.publish).toHaveBeenCalledWith(
        'rating.created',
        expect.objectContaining({ toUserId: 'user-1', roleRated: 'CLIENT' }),
      );
    });
  
    it('should derive toUserId/roleRated from the booking when omitted (passenger)', async () => {
      await service.create('user-1', { bookingId: 'booking-1', score: 4 });

      expect(prisma.rating.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          fromUserId: 'user-1',
          toUserId: 'driver-1',
          roleRated: 'DRIVER',
          tipAmount: 0,
        }),
      });
    });

    it('should derive the passenger as counterpart when the driver rates', async () => {
      await service.create('driver-1', { bookingId: 'booking-1', score: 3 });

      expect(prisma.rating.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          toUserId: 'user-1',
          roleRated: 'CLIENT',
        }),
      });
    });

    it('should reject a toUserId that does not match the booking', async () => {
      await expect(
        service.create('user-1', { ...dto, toUserId: 'someone-else' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reject when the booking has no driver yet', async () => {
      bookingClient.getBooking.mockResolvedValue({
        id: 'booking-1',
        status: 'COMPLETED',
        passengerId: 'user-1',
        driverId: null,
      });

      await expect(
        service.create('user-1', { bookingId: 'booking-1', score: 5 }),
      ).rejects.toThrow(BadRequestException);
    });
  });
});
