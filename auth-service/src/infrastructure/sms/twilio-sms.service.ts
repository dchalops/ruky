import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Twilio } from 'twilio';
import { ISmsService } from './sms.interface';

@Injectable()
export class TwilioSmsService implements ISmsService {
  private readonly logger = new Logger(TwilioSmsService.name);
  private readonly client: Twilio;
  private readonly fromPhone: string;

  constructor(private readonly config: ConfigService) {
    this.client = new Twilio(
      this.config.getOrThrow<string>('TWILIO_ACCOUNT_SID'),
      this.config.getOrThrow<string>('TWILIO_AUTH_TOKEN'),
    );
    this.fromPhone = this.config.getOrThrow<string>('TWILIO_PHONE_NUMBER');
  }

  async sendSms(to: string, body: string): Promise<void> {
    try {
      await this.client.messages.create({
        to,
        from: this.fromPhone,
        body,
      });
      this.logger.log(`SMS sent to ${to.slice(0, -4)}****`);
    } catch (error) {
      this.logger.error(`Failed to send SMS to ${to.slice(0, -4)}****`, error);
      throw error;
    }
  }
}
