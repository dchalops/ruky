import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger, BadRequestException } from '@nestjs/common';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import * as fs from 'fs';
import * as path from 'path';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ logger: false }),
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

  // File upload support
  // 15 MB: promo videos (images are still capped at 5 MB by UploadsController).
  await app.register(multipart, { limits: { fileSize: 15 * 1024 * 1024 } });

  // Ensure uploads directory exists before registering static plugin
  const uploadsRoot = path.join(process.cwd(), 'uploads');
  fs.mkdirSync(path.join(uploadsRoot, 'vehicles'), { recursive: true });
  fs.mkdirSync(path.join(uploadsRoot, 'ads'), { recursive: true });

  // Serve uploaded files at /uploads/
  await app.register(fastifyStatic, {
    root: uploadsRoot,
    prefix: '/uploads/',
    decorateReply: false,
  });

  app.enableCors({
    origin: process.env['CORS_ORIGIN'] || '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-trace-id'],
  });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Ruky Catalog Service')
    .setDescription('Rutas, paradas, horarios, vehículos, precios y configuración')
    .setVersion('1.0.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  const port = parseInt(process.env['PORT'] || '3003', 10);
  const host = process.env['HOST'] || '0.0.0.0';

  await app.listen(port, host);

  const logger = new Logger('Bootstrap');
  logger.log(`Catalog service running on http://${host}:${port}`);
  logger.log(`Swagger docs at http://${host}:${port}/api/docs`);
}

bootstrap();
