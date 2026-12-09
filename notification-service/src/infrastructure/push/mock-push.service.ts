import { Injectable, Logger } from '@nestjs/common';
import { IPushService } from './push.interface';

@Injectable()
export class MockPushService implements IPushService {
  private readonly logger = new Logger(MockPushService.name);
  public readonly sentMessages: Array<{ token: string; title: string; body: string; data?: Record<string, string> }> = [];

  async sendPush(
    deviceToken: string,
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    this.sentMessages.push({ token: deviceToken, title, body, data });
    this.logger.debug(`[MOCK PUSH] To: ${deviceToken.slice(0, 10)}... | Title: ${title}`);
  }

  getLastMessage() {
    return this.sentMessages[this.sentMessages.length - 1];
  }

  clear(): void {
    this.sentMessages.length = 0;
  }
}
