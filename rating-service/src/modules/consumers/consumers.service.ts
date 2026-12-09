import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { NotificationClient } from '../../clients/notification.client';

interface EventPayload {
  [key: string]: string;
}

@Injectable()
export class ConsumersService implements OnModuleInit {
  private readonly logger = new Logger(ConsumersService.name);
  private readonly RATING_REMINDER_DELAY_MS = 24 * 60 * 60 * 1000; // 24h

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitmq: RabbitMQService,
    private readonly notificationClient: NotificationClient,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.rabbitmq.subscribe(
      'booking.events',
      'booking.completed',
      'rating.booking.completed',
      async (msg) => {
        const payload: EventPayload = JSON.parse(msg.content.toString());
        this.logger.debug(
          `Received booking.completed: ${JSON.stringify(payload)}`,
        );
        await this.onBookingCompleted(payload);
      },
    );

    this.logger.log('Subscribed to booking.completed events');
  }

  private async onBookingCompleted(payload: EventPayload): Promise<void> {
    const bookingId = payload.booking_id;
    const passengerId = payload.passenger_id;
    const driverId = payload.driver_id;

    if (!bookingId || !passengerId) return;

    // Schedule a check after 24h — using setTimeout (for production, use a delayed queue)
    setTimeout(async () => {
      try {
        await this.checkAndSendReminder(bookingId, passengerId, 'DRIVER');
        if (driverId) {
          await this.checkAndSendReminder(bookingId, driverId, 'CLIENT');
        }
      } catch (error) {
        this.logger.error(
          `Rating reminder check failed for booking ${bookingId}`,
          error,
        );
      }
    }, this.RATING_REMINDER_DELAY_MS);
  }

  private async checkAndSendReminder(
    bookingId: string,
    userId: string,
    roleToRate: string,
  ): Promise<void> {
    // Check if user already rated
    const existing = await this.prisma.rating.findUnique({
      where: {
        bookingId_fromUserId: {
          bookingId,
          fromUserId: userId,
        },
      },
    });

    if (existing) return; // Already rated

    await this.notificationClient.sendRatingReminder(userId, bookingId);
    this.logger.log(
      `Sent rating reminder to ${userId} for booking ${bookingId}`,
    );
  }
}
