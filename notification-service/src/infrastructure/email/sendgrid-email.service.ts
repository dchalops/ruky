import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sgMail from '@sendgrid/mail';
import { IEmailService } from './email.interface';

@Injectable()
export class SendGridEmailService implements IEmailService {
  private readonly logger = new Logger(SendGridEmailService.name);
  private readonly fromEmail: string;
  private readonly fromName: string;

  constructor(private readonly config: ConfigService) {
    sgMail.setApiKey(this.config.getOrThrow<string>('SENDGRID_API_KEY'));
    this.fromEmail = this.config.get<string>('SENDGRID_FROM_EMAIL') || 'noreply@ruky.app';
    this.fromName = this.config.get<string>('SENDGRID_FROM_NAME') || 'Ruky';
  }

  async sendEmail(to: string, subject: string, htmlBody: string): Promise<void> {
    try {
      await sgMail.send({
        to,
        from: { email: this.fromEmail, name: this.fromName },
        subject,
        html: htmlBody,
      });
      this.logger.log(`Email sent to ${to}`);
    } catch (error) {
      this.logger.error(`Failed to send email to ${to}`, error);
      throw error;
    }
  }
}
