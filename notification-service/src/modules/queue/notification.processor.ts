import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationJobData } from './queue.service';

@Processor('notifications')
export class NotificationProcessor extends WorkerHost {
  private readonly logger = new Logger(NotificationProcessor.name);

  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly prisma: PrismaService,
  ) {
    super();
  }

  async process(job: Job<NotificationJobData>): Promise<void> {
    const { data } = job;
    this.logger.debug(
      `Processing ${data.channel} notification ${data.notificationId} (attempt ${job.attemptsMade + 1})`,
    );

    // Update job record
    await this.prisma.notificationJob.upsert({
      where: { id: data.notificationId },
      create: {
        id: data.notificationId,
        notificationId: data.notificationId,
        channel: data.channel,
        status: 'PROCESSING',
        attempts: job.attemptsMade + 1,
      },
      update: {
        status: 'PROCESSING',
        attempts: job.attemptsMade + 1,
      },
    });

    try {
      await this.notificationsService.dispatchToChannel(data);

      await this.prisma.notificationJob.update({
        where: { id: data.notificationId },
        data: {
          status: 'COMPLETED',
          processedAt: new Date(),
        },
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';

      await this.prisma.notificationJob.update({
        where: { id: data.notificationId },
        data: {
          status:
            job.attemptsMade + 1 >= (job.opts.attempts ?? 3)
              ? 'DEAD_LETTER'
              : 'FAILED',
          lastError: errorMessage,
        },
      });

      this.logger.error(
        `Failed ${data.channel} notification ${data.notificationId}: ${errorMessage}`,
      );
      throw error;
    }
  }
}
