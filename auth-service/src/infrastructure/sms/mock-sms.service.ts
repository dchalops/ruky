import { Injectable, Logger } from '@nestjs/common';
import { ISmsService } from './sms.interface';

@Injectable()
export class MockSmsService implements ISmsService {
  private readonly logger = new Logger(MockSmsService.name);
  public readonly sentMessages: Array<{ to: string; body: string }> = [];

  async sendSms(to: string, body: string): Promise<void> {
    this.sentMessages.push({ to, body });
    this.logger.debug(`[MOCK SMS] To: ${to} | Body: ${body}`);
  }

  getLastMessage(): { to: string; body: string } | undefined {
    return this.sentMessages[this.sentMessages.length - 1];
  }

  clear(): void {
    this.sentMessages.length = 0;
  }
}
