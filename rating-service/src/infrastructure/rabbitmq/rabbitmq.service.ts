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
    await this.channel.assertExchange('rating.events', 'topic', {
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
    this.channel.publish(
      'rating.events',
      routingKey,
      Buffer.from(JSON.stringify(payload)),
      { persistent: true, contentType: 'application/json' },
    );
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
        this.logger.error(`Error processing ${routingKey}`, error);
        this.channel.nack(msg, false, true);
      }
    });
    this.logger.log(`Subscribed to ${exchange}/${routingKey} → ${queueName}`);
  }
}
