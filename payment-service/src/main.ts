import multipart from '@fastify/multipart';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { ConfigService } from '@nestjs/config';
import { Logger, BadRequestException } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      logger: false,
      bodyLimit: 1048576,
    }),
    // JSON parsing is registered below (tolerates empty bodies).
    { bodyParser: false },
  );

  // JSON with an empty body (POST/DELETE sent with Content-Type:
  // application/json and no payload, e.g. POST /drivers/me/online from the
  // apps) is valid: treat it as no body instead of a 500. Malformed JSON is
  // still a 400. parseAs 'buffer': Content-Length is in bytes (accents).
  const fastifyJson = app.getHttpAdapter().getInstance();
  fastifyJson.removeContentTypeParser('application/json');
  fastifyJson.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
    // Stripe webhooks verify the signature over the raw payload.
    (req as unknown as { rawBody?: Buffer | string }).rawBody = body;
    const text = typeof body === 'string' ? body : body.toString('utf8');
    if (text.trim() === '') return done(null, undefined);
    try {
      done(null, JSON.parse(text));
    } catch {
      done(new BadRequestException('El cuerpo JSON no es válido'), undefined);
    }
  });

  // Bank-transfer receipts (POST /payments/transfer-receipts, field "file").
  await app.register(multipart as never, {
    limits: { fileSize: Number(process.env.MAX_UPLOAD_BYTES || 5 * 1024 * 1024), files: 1, fields: 5 },
  });

  app.enableCors({
    origin: true,
    credentials: true,
  });

  // Swagger
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Ruky Payment Service')
    .setDescription('Payment processing API — charges, refunds, payouts')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, document);

  const config = app.get(ConfigService);
  const port = config.get<number>('PORT') ?? 3009;

  await app.listen(port, '0.0.0.0');
  logger.log(`Payment service running on http://0.0.0.0:${port}`);
  logger.log(`Swagger docs at http://0.0.0.0:${port}/docs`);
}

bootstrap();
