import { Injectable, Logger } from '@nestjs/common';
import * as admin from 'firebase-admin';
import { ConfigService } from '@nestjs/config';
import { InvalidDeviceTokenError, IPushService } from './push.interface';

const INVALID_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

@Injectable()
export class FcmPushService implements IPushService {
  private readonly logger = new Logger(FcmPushService.name);

  constructor(config: ConfigService) {
    const projectId = config.get<string>('FIREBASE_PROJECT_ID');
    const serviceAccountPath = config.get<string>('FIREBASE_SERVICE_ACCOUNT_PATH');

    if (projectId && serviceAccountPath && !admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.cert(serviceAccountPath),
        projectId,
      });
    }
  }

  async sendPush(
    deviceToken: string,
    title: string,
    body: string,
    data?: Record<string, string>,
  ): Promise<void> {
    try {
      await admin.messaging().send({
        token: deviceToken,
        notification: { title, body },
        data: data || {},
        android: { priority: 'high' },
        apns: { payload: { aps: { sound: 'default', badge: 1 } } },
      });
      this.logger.log(`Push sent to ${deviceToken.slice(0, 10)}...`);
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code && INVALID_TOKEN_CODES.has(code)) {
        throw new InvalidDeviceTokenError(deviceToken, code);
      }
      this.logger.error(`Push failed to ${deviceToken.slice(0, 10)}...`, error);
      throw error;
    }
  }
}
