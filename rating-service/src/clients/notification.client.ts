import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class NotificationClient {
  private readonly logger = new Logger(NotificationClient.name);
  private readonly baseUrl: string;

  constructor(private readonly config: ConfigService) {
    this.baseUrl = this.config.getOrThrow<string>(
      'NOTIFICATION_SERVICE_URL',
    );
  }

  async sendRatingReminder(
    userId: string,
    bookingId: string,
  ): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/internal/notifications/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          templateKey: 'rating.reminder',
          variables: { booking_id: bookingId },
          channels: ['PUSH', 'IN_APP'],
        }),
        signal: AbortSignal.timeout(2000),
      });
      this.logger.log(
        `Sent rating reminder to ${userId} for booking ${bookingId}`,
      );
    } catch (error) {
      this.logger.error('Failed to send rating reminder', error);
    }
  }

  async notifyAdminHighSeverityReport(
    reportId: string,
    reportedUserId: string,
    description: string,
  ): Promise<void> {
    try {
      await fetch(`${this.baseUrl}/internal/notifications/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: 'admin',
          templateKey: 'report.high_severity',
          variables: {
            report_id: reportId,
            reported_user_id: reportedUserId,
            description: description.slice(0, 200),
          },
          channels: ['PUSH', 'IN_APP'],
        }),
        signal: AbortSignal.timeout(2000),
      });
    } catch (error) {
      this.logger.error('Failed to notify admin of high-severity report', error);
    }
  }
}
