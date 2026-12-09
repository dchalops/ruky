import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Roles } from '../../common/decorators/roles.decorator';
import { ServiceProxy } from '../../common/proxy/service-proxy';
import {
  CatalogPricingRule,
  fromPrivatePricing,
  fromRoutePricing,
  toPrivatePricing,
  toRoutePricing,
} from './pricing.mapper';
import { PrivatePricingDto, RoutePricingDto } from './pricing.dto';

/** Fallback when a private rule has no platformPct (catalog system parameter platform_fee_percentage). */
const DEFAULT_PLATFORM_PCT = 0.15;

interface RuleList {
  data: CatalogPricingRule[];
}

/**
 * admin-web pricing screens on top of catalog-service pricing rules
 * (versioned: every save creates a new ACTIVE version, the previous one becomes
 * HISTORICAL). RBAC: ADMIN reads, only SUPER_ADMIN edits tariffs.
 */
@Controller('api/v1/admin')
@Roles('ADMIN', 'SUPER_ADMIN')
export class PricingController {
  private readonly catalog: ServiceProxy;

  constructor(config: ConfigService) {
    this.catalog = new ServiceProxy('catalog', config.getOrThrow<string>('CATALOG_SERVICE_URL'));
  }

  // ── Shared routes ────────────────────────────────────────────────

  @Get('routes/:routeId/pricing')
  async routePricing(@Param('routeId', ParseUUIDPipe) routeId: string, @Req() req: any) {
    const rules = await this.listRules({ mode: 'SHARED', route_id: routeId }, req.headers.authorization);
    return rules.map(toRoutePricing);
  }

  @Post('routes/:routeId/pricing')
  @Roles('SUPER_ADMIN')
  async saveRoutePricing(
    @Param('routeId', ParseUUIDPipe) routeId: string,
    @Body() dto: RoutePricingDto,
    @Req() req: any,
  ) {
    const auth = req.headers.authorization;
    const active = (await this.listRules({ mode: 'SHARED', route_id: routeId, status: 'ACTIVE' }, auth))[0];

    let saved: CatalogPricingRule;
    if (active) {
      const fields = fromRoutePricing(dto, active);
      saved = await this.catalog.forward<CatalogPricingRule>({
        method: 'PATCH',
        path: `/api/v1/admin/pricing-rules/${active.id}`,
        body: fields,
        authorization: auth,
      });
    } else {
      // First route-specific rule: inherit minimum fare / per-stop fee from the global shared rule.
      const global = (await this.listRules({ mode: 'SHARED', status: 'ACTIVE' }, auth)).find((r) => !r.routeId && !r.categoryId);
      const fields = fromRoutePricing(dto, global ?? null);
      saved = await this.catalog.forward<CatalogPricingRule>({
        method: 'POST',
        path: '/api/v1/admin/pricing-rules',
        body: {
          ruleKey: `route_${routeId}`,
          name: `Tarifa ruta ${routeId.slice(0, 8)}`,
          mode: 'SHARED',
          routeId,
          perMinuteRate: 0,
          minimumFare: global ? Number(global.minimumFare) : dto.baseFare,
          perStopFee: global ? Number(global.perStopFee) : 0,
          ...fields,
        },
        authorization: auth,
      });
    }
    return toRoutePricing(saved);
  }

  // ── Private rides ────────────────────────────────────────────────

  @Get('private-pricing')
  async privatePricing(@Req() req: any) {
    const [rules, names] = await Promise.all([
      this.listRules({ mode: 'PRIVATE' }, req.headers.authorization),
      this.categoryNames(),
    ]);
    return rules.map((r) => toPrivatePricing(r, names, DEFAULT_PLATFORM_PCT));
  }

  @Post('private-pricing')
  @Roles('SUPER_ADMIN')
  async savePrivatePricing(@Body() dto: PrivatePricingDto, @Req() req: any) {
    const auth = req.headers.authorization;
    const fields = fromPrivatePricing(dto);
    const active = (
      await this.listRules({ mode: 'PRIVATE', status: 'ACTIVE', category_id: dto.categoryId }, auth)
    )[0];

    const saved = active
      ? await this.catalog.forward<CatalogPricingRule>({
          method: 'PATCH',
          path: `/api/v1/admin/pricing-rules/${active.id}`,
          body: fields,
          authorization: auth,
        })
      : await this.catalog.forward<CatalogPricingRule>({
          method: 'POST',
          path: '/api/v1/admin/pricing-rules',
          body: {
            ruleKey: `private_${dto.categoryId}`,
            name: `Privado ${dto.categoryId.slice(0, 8)}`,
            mode: 'PRIVATE',
            categoryId: dto.categoryId,
            ...fields,
          },
          authorization: auth,
        });
    return toPrivatePricing(saved, await this.categoryNames(), DEFAULT_PLATFORM_PCT);
  }

  // ── helpers ──────────────────────────────────────────────────────

  private async listRules(query: Record<string, string>, authorization?: string) {
    const res = await this.catalog.forward<RuleList>({
      method: 'GET',
      path: '/api/v1/admin/pricing-rules',
      query: { ...query, per_page: 100 },
      authorization,
    });
    return res.data ?? [];
  }

  private async categoryNames(): Promise<Map<string, string>> {
    try {
      const cats = await this.catalog.forward<{ id: string; name: string }[]>({
        method: 'GET',
        path: '/api/v1/service-categories',
      });
      return new Map(cats.map((c) => [c.id, c.name]));
    } catch {
      return new Map();
    }
  }
}
