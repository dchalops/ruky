import { Injectable, Logger } from '@nestjs/common';
import { IEmailService } from './email.interface';

@Injectable()
export class MockEmailService implements IEmailService {
  private readonly logger = new Logger(MockEmailService.name);
  public readonly sentMessages: Array<{ to: string; subject: string; htmlBody: string }> = [];

  async sendEmail(to: string, subject: string, htmlBody: string): Promise<void> {
    this.sentMessages.push({ to, subject, htmlBody });
    this.logger.debug(`[MOCK EMAIL] To: ${to} | Subject: ${subject}`);
  }

  getLastMessage() {
    return this.sentMessages[this.sentMessages.length - 1];
  }

  clear(): void {
    this.sentMessages.length = 0;
  }
}
