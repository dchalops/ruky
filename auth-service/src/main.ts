import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Logger, BadRequestException } from '@nestjs/common';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    // Face login sends two JPEG frames as base64 (~0.2–2 MB).
    new FastifyAdapter({ logger: false, bodyLimit: 10 * 1024 * 1024 }),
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

  app.enableCors({
    origin: process.env['CORS_ORIGIN'] || '*',
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'Idempotency-Key',
      'x-trace-id',
    ],
  });

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Ruky Auth Service')
    .setDescription('API de autenticación y autorización para Ruky')
    .setVersion('1.0.0')
    .addBearerAuth()
    .addServer('/')
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);

  const port = parseInt(process.env['PORT'] || '3000', 10);
  const host = process.env['HOST'] || '0.0.0.0';

  await app.listen(port, host);

  const logger = new Logger('Bootstrap');
  logger.log(`Auth service running on http://${host}:${port}`);
  logger.log(`Swagger docs at http://${host}:${port}/api/docs`);
}

bootstrap();
