import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as amqplib from 'amqplib';

export type EventHandler = (payload: Record<string, any>) => Promise<void>;

/**
 * Topic-exchange publisher/consumer. user-service publishes on `user.events`.
 * Consumers get the parsed JSON body; messages published by the Go services
 * are wrapped in an outbox envelope ({ event_type, payload }) and are
 * unwrapped here so handlers always see the business payload.
 */
@Injectable()
export class RabbitMQService implements OnModuleInit, OnModuleDestroy {
  static readonly EXCHANGE = 'user.events';

  private readonly logger = new Logger(RabbitMQService.name);
  // 'any' handles amqplib version differences (Connection vs ChannelModel)
  private connection: any;
  private channel?: amqplib.Channel;
  private initPromise?: Promise<void>;

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    await this.ensureInitialized();
  }

  ensureInitialized(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const url = this.config.getOrThrow<string>('RABBITMQ_URL');
        this.connection = await amqplib.connect(url);
        const channel: amqplib.Channel = await this.connection.createChannel();
        await channel.prefetch(20);
        await channel.assertExchange(RabbitMQService.EXCHANGE, 'topic', {
          durable: true,
        });
        this.channel = channel;
        this.logger.log('Connected to RabbitMQ');
      })().catch((err) => {
        this.initPromise = undefined;
        throw err;
      });
    }
    return this.initPromise;
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.channel?.close();
      await this.connection?.close();
      this.logger.log('Disconnected from RabbitMQ');
    } catch {
      this.logger.warn('RabbitMQ disconnect error (may already be closed)');
    }
  }

  isConnected(): boolean {
    return !!this.channel;
  }

  /** Publish on `user.events`. Failures are logged, never thrown to callers. */
  async publish(routingKey: string, payload: Record<string, unknown>): Promise<void> {
    try {
      await this.ensureInitialized();
      this.channel!.publish(
        RabbitMQService.EXCHANGE,
        routingKey,
        Buffer.from(
          JSON.stringify({ ...payload, occurredAt: new Date().toISOString() }),
        ),
        { persistent: true, contentType: 'application/json', timestamp: Date.now() },
      );
      this.logger.debug(`Published ${routingKey}`);
    } catch (error) {
      this.logger.error(`Failed to publish ${routingKey}`, error as Error);
    }
  }

  async subscribe(
    exchange: string,
    routingKey: string,
    queueName: string,
    handler: EventHandler,
  ): Promise<void> {
    await this.ensureInitialized();
    const ch = this.channel!;
    await ch.assertExchange(exchange, 'topic', { durable: true });
    const q = await ch.assertQueue(queueName, { durable: true });
    await ch.bindQueue(q.queue, exchange, routingKey);
    await ch.consume(q.queue, async (msg) => {
      if (!msg) return;
      let body: Record<string, any>;
      try {
        body = JSON.parse(msg.content.toString());
      } catch {
        this.logger.warn(`Discarding non-JSON message on ${routingKey}`);
        ch.ack(msg);
        return;
      }
      const payload =
        body && body.event_type && body.payload && typeof body.payload === 'object'
          ? body.payload
          : body;
      try {
        await handler(payload);
        ch.ack(msg);
      } catch (error) {
        this.logger.error(`Error processing ${routingKey}`, error as Error);
        // Requeue once; a redelivered message that fails again is dropped.
        ch.nack(msg, false, !msg.fields.redelivered);
      }
    });
    this.logger.log(`Subscribed to ${exchange}/${routingKey} -> ${queueName}`);
  }
}
