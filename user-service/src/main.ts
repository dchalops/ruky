import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger, BadRequestException } from '@nestjs/common';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import * as fs from 'fs';
import * as path from 'path';
import { AppModule } from './app.module';
import { AVATAR_PUBLIC_PREFIX } from './infrastructure/storage/public-url.service';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ logger: false, trustProxy: true }),
    // JSON parsing is registered below (tolerates empty bodies).
    { bodyParser: false },
  );

  // JSON with an empty body (POST/DELETE sent with Content-Type:
  // application/json and no payload, e.g. POST /drivers/me/online from the
  // apps) is valid: treat it as no body instead of a 500. Malformed JSON is
  // still a 400. parseAs 'buffer': Content-Length is in bytes (accents).
  const fastifyJson = app.getHttpAdapter().getInstance();
  fastifyJson.removeContentTypeParser('application/json');
  fastifyJson.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    if (text.trim() === '') return done(null, undefined);
    try {
      done(null, JSON.parse(text));
    } catch {
      done(new BadRequestException('El cuerpo JSON no es válido'), undefined);
    }
  });

  const maxUpload = parseInt(process.env['MAX_UPLOAD_BYTES'] || `${5 * 1024 * 1024}`, 10);
  await app.register(multipart, {
    limits: { fileSize: maxUpload, files: 1, fields: 10 },
  });

  // Avatars are public images; driver documents (PII) are NOT served
  // statically — only through signed URLs (DocumentFilesController).
  const avatarsRoot = path.resolve(process.env['UPLOAD_DIR'] || 'uploads', 'avatars');
  fs.mkdirSync(avatarsRoot, { recursive: true });
  await app.register(fastifyStatic, {
    root: avatarsRoot,
    prefix: AVATAR_PUBLIC_PREFIX,
    decorateReply: false,
    index: false,
    list: false,
  });

  app.enableCors({
    origin: process.env['CORS_ORIGIN'] || '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-trace-id'],
  });
  app.enableShutdownHooks();

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Ruky User Service')
    .setDescription(
      'Perfiles de cliente y conductor, documentos/KYC, disponibilidad del conductor, ' +
        'contactos de emergencia, ubicaciones favoritas y métodos de pago tokenizados',
    )
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  const port = parseInt(process.env['PORT'] || '3002', 10);
  const host = process.env['HOST'] || '0.0.0.0';
  await app.listen(port, host);

  const logger = new Logger('Bootstrap');
  logger.log(`User service running on http://${host}:${port}`);
  logger.log(`Swagger docs at http://${host}:${port}/api/docs`);
}

bootstrap();
