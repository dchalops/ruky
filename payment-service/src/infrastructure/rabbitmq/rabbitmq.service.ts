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
  private initialized = false;

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    await this.ensureInitialized();
  }

  async ensureInitialized(): Promise<void> {
    if (this.initialized) return;
    const url = this.config.getOrThrow<string>('RABBITMQ_URL');
    this.connection = await amqplib.connect(url);
    this.channel = await this.connection.createChannel();
    await this.channel.assertExchange('payment.events', 'topic', {
      durable: true,
    });
    this.initialized = true;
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

  getChannel(): amqplib.Channel {
    return this.channel;
  }

  async publish(
    routingKey: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.ensureInitialized();
    const ok = this.channel.publish(
      'payment.events',
      routingKey,
      Buffer.from(JSON.stringify(payload)),
      { persistent: true, contentType: 'application/json' },
    );
    if (!ok) {
      // Write buffer full: wait for drain so the outbox does not outrun the socket.
      await new Promise<void>((resolve) => this.channel.once('drain', () => resolve()));
    }
  }

  async subscribe(
    exchange: string,
    routingKey: string,
    queueName: string,
    handler: (msg: amqplib.ConsumeMessage) => Promise<void>,
  ): Promise<void> {
    await this.ensureInitialized();
    await this.channel.assertExchange(exchange, 'topic', { durable: true });
    const q = await this.channel.assertQueue(queueName, { durable: true });
    await this.channel.bindQueue(q.queue, exchange, routingKey);
    await this.channel.consume(q.queue, async (msg) => {
      if (!msg) return;
      try {
        await handler(msg);
        this.channel.ack(msg);
      } catch (error) {
        // Retry once; drop a message that fails again (poison message).
        const requeue = !msg.fields.redelivered;
        this.logger.error(
          `Error processing ${routingKey} (${requeue ? 'requeued' : 'dropped after retry'})`,
          error,
        );
        this.channel.nack(msg, false, requeue);
      }
    });
    this.logger.log(`Subscribed to ${exchange}/${routingKey} → ${queueName}`);
  }
}
