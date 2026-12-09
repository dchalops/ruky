import {
  Injectable,
  Logger,
  ConflictException,
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { BookingClient } from '../../clients/booking.client';
import { Rating } from '@prisma/client';
import { CreateRatingDto, RatingResponse } from './dto/rating.dto';

@Injectable()
export class RatingsService {
  private readonly logger = new Logger(RatingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitmq: RabbitMQService,
    private readonly bookingClient: BookingClient,
  ) {}

  async create(
    fromUserId: string,
    dto: CreateRatingDto,
    authorization?: string,
  ): Promise<RatingResponse> {
    // Validate score range
    if (dto.score < 1 || dto.score > 5) {
      throw new UnprocessableEntityException('Score must be between 1 and 5');
    }

    // Verify booking exists and is COMPLETED (caller's JWT is forwarded:
    // booking-service only shows bookings to their passenger/driver/staff)
    const booking = await this.bookingClient.getBooking(
      dto.bookingId,
      authorization,
    );
    if (!booking) {
      throw new BadRequestException('Booking not found');
    }
    if (booking.status !== 'COMPLETED') {
      throw new BadRequestException(
        'Can only rate completed bookings',
      );
    }

    // Verify the rater is a participant and derive the counterpart:
    // the passenger rates the driver (DRIVER), the driver rates the passenger (CLIENT)
    let toUserId: string | null;
    let roleRated: 'DRIVER' | 'CLIENT';
    if (fromUserId === booking.passengerId) {
      toUserId = booking.driverId;
      roleRated = 'DRIVER';
    } else if (booking.driverId && fromUserId === booking.driverId) {
      toUserId = booking.passengerId;
      roleRated = 'CLIENT';
    } else {
      throw new BadRequestException(
        'You are not a participant of this booking',
      );
    }
    if (!toUserId) {
      throw new BadRequestException('Booking has no counterpart to rate');
    }
    if (
      (dto.toUserId && dto.toUserId !== toUserId) ||
      (dto.roleRated && dto.roleRated !== roleRated)
    ) {
      throw new BadRequestException(
        'toUserId/roleRated do not match the booking participants',
      );
    }

    // Check for duplicate (idempotent by booking_id + from_user_id)
    const existing = await this.prisma.rating.findUnique({
      where: {
        bookingId_fromUserId: {
          bookingId: dto.bookingId,
          fromUserId,
        },
      },
    });
    if (existing) {
      throw new ConflictException('Rating already submitted for this booking');
    }

    // Create rating
    const rating = await this.prisma.rating.create({
      data: {
        bookingId: dto.bookingId,
        fromUserId,
        toUserId,
        roleRated,
        score: dto.score,
        comment: dto.comment,
        tipAmount: dto.tipAmount ?? 0,
      },
    });

    // Emit event — user-service consumes it (rating.events / rating.created)
    // and recomputes the rated user's average itself.
    await this.rabbitmq.publish('rating.created', {
      ratingId: rating.id,
      bookingId: dto.bookingId,
      fromUserId,
      toUserId,
      roleRated,
      score: dto.score,
      tipAmount: dto.tipAmount ?? 0,
    });

    return this.toResponse(rating);
  }

  async getRatingsForUser(userId: string, role?: string) {
    const where: Record<string, unknown> = { toUserId: userId };
    if (role) where.roleRated = role;

    const [ratings, aggregate] = await Promise.all([
      this.prisma.rating.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      this.prisma.rating.aggregate({
        where,
        _avg: { score: true },
        _count: { score: true },
      }),
    ]);

    return {
      items: ratings.map((r) => this.toResponse(r)),
      avgScore: aggregate._avg.score
        ? parseFloat(aggregate._avg.score.toFixed(2))
        : null,
      totalCount: aggregate._count.score,
    };
  }

  async getRatingsForBooking(bookingId: string) {
    const ratings = await this.prisma.rating.findMany({
      where: { bookingId },
    });
    return ratings.map((r) => this.toResponse(r));
  }

  /** Prisma Decimal serialises as a string; clients expect a number. */
  private toResponse(rating: Rating): RatingResponse {
    return {
      id: rating.id,
      bookingId: rating.bookingId,
      fromUserId: rating.fromUserId,
      toUserId: rating.toUserId,
      roleRated: rating.roleRated,
      score: rating.score,
      comment: rating.comment,
      tipAmount: Number(rating.tipAmount ?? 0),
      createdAt: new Date(rating.createdAt).toISOString(),
    };
  }
}
