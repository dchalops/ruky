import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { RedisService } from '../../infrastructure/redis/redis.service';

export interface NotificationJobData {
  notificationId: string;
  /** Recipient — used to resolve FCM tokens at delivery time. */
  userId?: string;
  channel: string;
  title: string;
  body: string;
  data?: Record<string, string>;
  deviceToken?: string;
  phone?: string;
  email?: string;
  priority: 'high' | 'normal' | 'low';
}

const PRIORITY_MAP: Record<string, number> = {
  high: 1,
  normal: 5,
  low: 10,
};

@Injectable()
export class QueueService {
  private readonly logger = new Logger(QueueService.name);

  constructor(
    @InjectQueue('notifications') private readonly queue: Queue,
    private readonly redis: RedisService,
  ) {}

  async enqueue(job: NotificationJobData): Promise<void> {
    // Idempotency: skip if already queued
    const idempotencyKey = `notif:queued:${job.notificationId}:${job.channel}`;
    const alreadyQueued = await this.redis.exists(idempotencyKey);
    if (alreadyQueued) {
      this.logger.debug(`Already queued: ${job.notificationId}:${job.channel}`);
      return;
    }

    await this.queue.add('send-notification', job, {
      priority: PRIORITY_MAP[job.priority] ?? 5,
      attempts: 3,
      backoff: {
        type: 'exponential',
        delay: 1000,
      },
      removeOnComplete: 100,
      removeOnFail: 500,
    });

    await this.redis.set(idempotencyKey, '1', 3600);
    this.logger.debug(
      `Enqueued ${job.channel} notification ${job.notificationId} (${job.priority})`,
    );
  }
}
