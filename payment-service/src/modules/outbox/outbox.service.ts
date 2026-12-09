import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';

@Injectable()
export class OutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxService.name);
  private intervalRef?: NodeJS.Timeout;
  private readonly POLL_INTERVAL_MS = 1000;
  private readonly BATCH_SIZE = 100;
  private readonly MAX_ATTEMPTS = 5;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitmq: RabbitMQService,
  ) {}

  onModuleInit(): void {
    this.intervalRef = setInterval(() => {
      this.pollAndPublish().catch((err) =>
        this.logger.error('Outbox poll error', err),
      );
    }, this.POLL_INTERVAL_MS);
    this.logger.log('Outbox worker started');
  }

  onModuleDestroy(): void {
    if (this.intervalRef) clearInterval(this.intervalRef);
  }

  private async pollAndPublish(): Promise<void> {
    // Claim batch with optimistic lock
    const events = await this.prisma.outboxEvent.findMany({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'asc' },
      take: this.BATCH_SIZE,
    });

    if (events.length === 0) return;

    // Mark as PROCESSING
    const ids = events.map((e) => e.id);
    await this.prisma.outboxEvent.updateMany({
      where: { id: { in: ids }, status: 'PENDING' },
      data: { status: 'PROCESSING' },
    });

    for (const event of events) {
      try {
        // Same envelope as the Go services' outbox workers, so consumers
        // (booking-service saga, notification-service) can read `payload`.
        await this.rabbitmq.publish(event.eventType, {
          event_id: event.id,
          event_type: event.eventType,
          aggregate_type: event.aggregateType,
          aggregate_id: event.aggregateId,
          payload: event.payload as Record<string, unknown>,
          timestamp: event.createdAt.toISOString(),
          metadata: { source_service: 'payment-service' },
        });

        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: { status: 'PROCESSED', processedAt: new Date() },
        });
      } catch (error) {
        const attempts = event.attempts + 1;
        const errorMessage =
          error instanceof Error ? error.message : 'Unknown error';

        await this.prisma.outboxEvent.update({
          where: { id: event.id },
          data: {
            status: attempts >= this.MAX_ATTEMPTS ? 'DEAD_LETTER' : 'PENDING',
            attempts,
            lastError: errorMessage,
          },
        });

        this.logger.error(
          `Outbox event ${event.id} failed (attempt ${attempts}): ${errorMessage}`,
        );
      }
    }
  }
}
