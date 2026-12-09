export interface IPushService {
  sendPush(deviceToken: string, title: string, body: string, data?: Record<string, string>): Promise<void>;
}

export const PUSH_SERVICE = Symbol('PUSH_SERVICE');

/** Thrown when FCM reports a token as unregistered/invalid (caller should drop it). */
export class InvalidDeviceTokenError extends Error {
  constructor(public readonly token: string, cause?: string) {
    super(`Invalid FCM token${cause ? `: ${cause}` : ''}`);
    this.name = 'InvalidDeviceTokenError';
  }
}
