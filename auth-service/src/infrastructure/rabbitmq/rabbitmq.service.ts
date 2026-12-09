import {
  Injectable,
  OnModuleInit,
  OnModuleDestroy,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as amqplib from 'amqplib';

@Injectable()
export class RabbitMQService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RabbitMQService.name);
  // Use 'any' to handle amqplib version differences (Connection vs ChannelModel)
  private connection!: any;
  private channel!: amqplib.Channel;

  static readonly EXCHANGE = 'auth.events';

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    const url = this.config.getOrThrow<string>('RABBITMQ_URL');
    this.connection = await amqplib.connect(url);
    this.channel = await this.connection.createChannel();
    await this.channel.assertExchange(RabbitMQService.EXCHANGE, 'topic', {
      durable: true,
    });
    this.logger.log('Connected to RabbitMQ');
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

  async publish(routingKey: string, payload: Record<string, unknown>): Promise<void> {
    const message = Buffer.from(JSON.stringify(payload));
    this.channel.publish(RabbitMQService.EXCHANGE, routingKey, message, {
      persistent: true,
      contentType: 'application/json',
      timestamp: Date.now(),
    });
    this.logger.debug(`Published ${routingKey} to ${RabbitMQService.EXCHANGE}`);
  }

  /**
   * Binds a durable queue to `exchange`/`routingKey` and consumes it.
   * Handlers receive the business payload: Go outbox envelopes
   * ({ event_type, payload, ... }) are unwrapped, plain JSON bodies (NestJS
   * publishers such as user-service) are passed as-is. A failing message is
   * requeued once, then dropped.
   */
  async subscribe(
    exchange: string,
    routingKey: string,
    queueName: string,
    handler: RabbitMQEventHandler,
  ): Promise<void> {
    if (!this.channel) {
      throw new Error('RabbitMQ channel not initialised');
    }
    const ch = this.channel;
    await ch.assertExchange(exchange, 'topic', { durable: true });
    const q = await ch.assertQueue(queueName, { durable: true });
    await ch.bindQueue(q.queue, exchange, routingKey);
    await ch.consume(q.queue, async (msg) => {
      if (!msg) return;
      let body: unknown;
      try {
        body = JSON.parse(msg.content.toString());
      } catch {
        this.logger.warn(`Discarding non-JSON message on ${routingKey}`);
        ch.ack(msg);
        return;
      }
      const payload = unwrapEnvelope(body);
      try {
        await handler(payload);
        ch.ack(msg);
      } catch (error) {
        this.logger.error(
          `Error processing ${routingKey}: ${error instanceof Error ? error.message : String(error)}`,
        );
        ch.nack(msg, false, !msg.fields.redelivered);
      }
    });
    this.logger.log(`Subscribed to ${exchange}/${routingKey} -> ${queueName}`);
  }
}

export type RabbitMQEventHandler = (payload: Record<string, unknown>) => Promise<void>;

export function unwrapEnvelope(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object') return {};
  const b = body as Record<string, unknown>;
  if (b.event_type && b.payload && typeof b.payload === 'object') {
    return b.payload as Record<string, unknown>;
  }
  return b;
}
