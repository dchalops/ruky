import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma/prisma.service';
import { RedisService } from './redis/redis.service';
import { RabbitMQService } from './rabbitmq/rabbitmq.service';
import { FileStorageService } from './storage/file-storage.service';
import { PiiAuditService } from './audit/pii-audit.service';
import { PublicUrlService } from './storage/public-url.service';
import { SignedUrlService } from './storage/signed-url.service';
import { AuthClient } from '../clients/auth.client';
import { CatalogClient } from '../clients/catalog.client';
import { NotificationClient } from '../clients/notification.client';

const providers = [
  PrismaService,
  RedisService,
  RabbitMQService,
  FileStorageService,
  PublicUrlService,
  SignedUrlService,
  PiiAuditService,
  AuthClient,
  CatalogClient,
  NotificationClient,
];

/** One shared instance of each infrastructure client (one DB pool, one AMQP channel). */
@Global()
@Module({
  providers,
  exports: providers,
})
export class InfrastructureModule {}
