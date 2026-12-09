import { Injectable, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as amqplib from 'amqplib';

@Injectable()
export class RabbitMQService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RabbitMQService.name);
  // Use 'any' to handle amqplib version differences (Connection vs ChannelModel)
  private connection!: any;
  private channel!: amqplib.Channel;
  private readonly exchange = 'catalog.events';

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    const url = this.config.getOrThrow<string>('RABBITMQ_URL');
    this.connection = await amqplib.connect(url);
    this.channel = await this.connection.createChannel();
    await this.channel.assertExchange(this.exchange, 'topic', { durable: true });
    this.logger.log(`RabbitMQ connected, exchange "${this.exchange}" ready`);
  }

  async onModuleDestroy(): Promise<void> {
    await this.channel?.close();
    await this.connection?.close();
  }

  async publish(routingKey: string, payload: Record<string, unknown>): Promise<void> {
    const message = Buffer.from(JSON.stringify({
      event: routingKey,
      timestamp: new Date().toISOString(),
      data: payload,
    }));

    this.channel.publish(this.exchange, routingKey, message, {
      persistent: true,
      contentType: 'application/json',
    });

    this.logger.debug(`Published ${routingKey} to ${this.exchange}`);
  }
}
