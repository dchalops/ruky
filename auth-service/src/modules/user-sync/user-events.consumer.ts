import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import {
  RabbitMQEventHandler,
  RabbitMQService,
} from '../../infrastructure/rabbitmq/rabbitmq.service';
import { UserSyncService } from './user-sync.service';

export const USER_EVENTS_EXCHANGE = 'user.events';

/** Subscribes auth-service to the user-service events it mirrors. */
@Injectable()
export class UserEventsConsumer implements OnApplicationBootstrap {
  private readonly logger = new Logger(UserEventsConsumer.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly sync: UserSyncService,
  ) {}

  bindings(): Array<[string, RabbitMQEventHandler]> {
    return [
      ['user.profile_updated', (p) => this.sync.onProfileUpdated(p)],
      ['user.deletion_requested', (p) => this.sync.onDeletionRequested(p)],
      ['user.deletion_cancelled', (p) => this.sync.onDeletionCancelled(p)],
      ['user.anonymized', (p) => this.sync.onAnonymized(p)],
    ];
  }

  async onApplicationBootstrap(): Promise<void> {
    for (const [routingKey, handler] of this.bindings()) {
      try {
        await this.rabbitmq.subscribe(
          USER_EVENTS_EXCHANGE,
          routingKey,
          `auth-service.${routingKey}`,
          handler,
        );
      } catch (error) {
        this.logger.error(
          `Could not subscribe to ${USER_EVENTS_EXCHANGE}/${routingKey}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }
}
