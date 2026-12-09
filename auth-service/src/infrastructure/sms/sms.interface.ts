export interface ISmsService {
  sendSms(to: string, body: string): Promise<void>;
}

export const SMS_SERVICE = Symbol('SMS_SERVICE');
