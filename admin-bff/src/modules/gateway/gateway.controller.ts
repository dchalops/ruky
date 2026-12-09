import { All, Controller, HttpStatus, Logger, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FastifyReply, FastifyRequest } from 'fastify';
import { Public } from '../../common/decorators/public.decorator';
import { resolveGatewayRoute } from './gateway.rules';

const FORWARDED_REQUEST_HEADERS = ['authorization', 'content-type', 'accept', 'idempotency-key', 'x-trace-id', 'accept-language'];
const FORWARDED_RESPONSE_HEADERS = ['content-type', 'content-disposition', 'cache-control', 'location', 'x-trace-id'];
const TIMEOUT_MS = 15_000;

/**
 * Wildcard pass-through for `/api/v1/admin/*` paths owned by other services
 * (see gateway.rules.ts). Authentication and RBAC are enforced by the target
 * service, which receives the caller's JWT unchanged; admin-bff only refuses
 * unauthenticated calls to non-public rules early.
 */
@Public()
@Controller('api/v1/admin')
export class GatewayController {
  private readonly logger = new Logger(GatewayController.name);

  constructor(private readonly config: ConfigService) {}

  @All('*')
  async forward(@Req() req: FastifyRequest, @Res() reply: FastifyReply): Promise<void> {
    const route = resolveGatewayRoute(req.url);
    if (!route) {
      return this.problem(reply, req.url, HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Recurso no encontrado');
    }
    if (!route.rule.public && !req.headers.authorization) {
      return this.problem(reply, req.url, HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED', 'Token requerido');
    }

    const baseUrl = this.config.get<string>(route.rule.serviceEnv);
    if (!baseUrl) {
      this.logger.error(`${route.rule.serviceEnv} is not configured`);
      return this.problem(reply, req.url, HttpStatus.BAD_GATEWAY, 'UPSTREAM_NOT_CONFIGURED', 'Servicio no configurado');
    }

    const headers: Record<string, string> = {};
    for (const name of FORWARDED_REQUEST_HEADERS) {
      const value = req.headers[name];
      if (typeof value === 'string') headers[name] = value;
    }

    let body: string | ArrayBuffer | undefined;
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.body !== undefined && req.body !== null) {
      // multipart arrives as a raw Buffer (see main.ts content-type parser); JSON was parsed by Fastify
      if (Buffer.isBuffer(req.body)) {
        const raw = req.body;
        body = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
      } else {
        body = JSON.stringify(req.body);
      }
    }

    let upstream: Response;
    try {
      upstream = await fetch(new URL(route.upstreamPath, baseUrl), {
        method: req.method,
        headers,
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn(`${req.method} ${route.upstreamPath} failed: ${(error as Error).message}`);
      return this.problem(reply, req.url, HttpStatus.BAD_GATEWAY, 'UPSTREAM_UNAVAILABLE', 'Servicio no disponible');
    }

    reply.status(upstream.status);
    for (const name of FORWARDED_RESPONSE_HEADERS) {
      const value = upstream.headers.get(name);
      if (value) reply.header(name, value);
    }
    reply.send(Buffer.from(await upstream.arrayBuffer()));
  }

  private problem(reply: FastifyReply, instance: string, status: number, type: string, detail: string): void {
    reply.status(status).send({ type, title: HttpStatus[status], status, detail, instance });
  }
}
