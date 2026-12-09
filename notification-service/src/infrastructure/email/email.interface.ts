export interface IEmailService {
  sendEmail(to: string, subject: string, htmlBody: string): Promise<void>;
}

export const EMAIL_SERVICE = Symbol('EMAIL_SERVICE');
