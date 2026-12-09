import { HttpException, HttpStatus, Logger } from '@nestjs/common';

export interface ProxyRequest {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  query?: Record<string, unknown>;
  body?: unknown;
  authorization?: string;
}

/**
 * Transparent pass-through to a backend service: forwards method, path,
 * query string, JSON body and the caller's Authorization header, and
 * re-throws backend errors with their original status and problem body so
 * the frontend sees exactly what the owning service answered.
 */
export class ServiceProxy {
  private readonly logger: Logger;

  constructor(
    private readonly serviceName: string,
    private readonly baseUrl: string,
    private readonly timeoutMs = 5000,
  ) {
    this.logger = new Logger(`${serviceName}Proxy`);
  }

  async forward<T = unknown>(req: ProxyRequest): Promise<T> {
    const url = new URL(req.path, this.baseUrl);
    for (const [key, value] of Object.entries(req.query ?? {})) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (req.authorization) headers.Authorization = req.authorization;
    const hasBody = req.body !== undefined && req.method !== 'GET' && req.method !== 'DELETE';
    if (hasBody) headers['Content-Type'] = 'application/json';

    let response: Response;
    try {
      response = await fetch(url, {
        method: req.method,
        headers,
        body: hasBody ? JSON.stringify(req.body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      this.logger.warn(`${req.method} ${url.pathname} failed: ${(error as Error).message}`);
      throw new HttpException(
        {
          type: 'UPSTREAM_UNAVAILABLE',
          title: 'Servicio no disponible',
          status: HttpStatus.BAD_GATEWAY,
          detail: `${this.serviceName} no respondió`,
        },
        HttpStatus.BAD_GATEWAY,
      );
    }

    const text = await response.text();
    let payload: unknown = text;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      // Non-JSON body: keep raw text
    }

    if (!response.ok) {
      throw new HttpException(payload ?? response.statusText, response.status);
    }
    return payload as T;
  }
}
