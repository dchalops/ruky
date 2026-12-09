import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Roles } from '../../common/decorators/roles.decorator';
import { ServiceProxy } from '../../common/proxy/service-proxy';

/**
 * Staff support-ticket endpoints. rating-service owns tickets and enforces
 * roles itself; admin-bff proxies 1:1 forwarding the caller's token.
 * Bodies and query strings are validated by rating-service (unknown query
 * params are rejected there with 400), so they are passed through untouched.
 */
@Controller('api/v1/admin/support/tickets')
@Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT')
export class SupportController {
  private readonly proxy: ServiceProxy;

  constructor(config: ConfigService) {
    this.proxy = new ServiceProxy('rating', config.getOrThrow<string>('RATING_SERVICE_URL'));
  }

  @Get()
  list(@Query() query: Record<string, unknown>, @Req() req: any) {
    return this.proxy.forward({
      method: 'GET',
      path: '/api/v1/admin/support/tickets',
      query,
      authorization: req.headers.authorization,
    });
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.proxy.forward({
      method: 'GET',
      path: `/api/v1/admin/support/tickets/${id}`,
      authorization: req.headers.authorization,
    });
  }

  @Get(':id/messages')
  messages(@Param('id', ParseUUIDPipe) id: string, @Req() req: any) {
    return this.proxy.forward({
      method: 'GET',
      path: `/api/v1/admin/support/tickets/${id}/messages`,
      authorization: req.headers.authorization,
    });
  }

  @Post(':id/messages')
  addMessage(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.proxy.forward({
      method: 'POST',
      path: `/api/v1/admin/support/tickets/${id}/messages`,
      body,
      authorization: req.headers.authorization,
    });
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Req() req: any) {
    return this.proxy.forward({
      method: 'PATCH',
      path: `/api/v1/admin/support/tickets/${id}`,
      body,
      authorization: req.headers.authorization,
    });
  }
}
