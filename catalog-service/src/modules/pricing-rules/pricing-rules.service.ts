import { Injectable, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { PricingMode, PricingRule, PricingRuleStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { CreatePricingRuleDto, UpdatePricingRuleDto } from './dto/create-pricing-rule.dto';

@Injectable()
export class PricingRulesService {
  private readonly logger = new Logger(PricingRulesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitmq: RabbitMQService,
  ) {}

  async list(params: { page?: number; perPage?: number; status?: string; categoryId?: string; mode?: string; routeId?: string }) {
    const page = params.page || 1;
    const perPage = params.perPage || 20;
    const where: Record<string, unknown> = {};
    if (params.status) where['status'] = params.status;
    if (params.categoryId) where['categoryId'] = params.categoryId;
    if (params.mode) where['mode'] = params.mode;
    if (params.routeId) where['routeId'] = params.routeId;

    const [data, total] = await this.prisma.$transaction([
      this.prisma.pricingRule.findMany({
        where,
        skip: (page - 1) * perPage,
        take: perPage,
        orderBy: [{ ruleKey: 'asc' }, { version: 'desc' }],
      }),
      this.prisma.pricingRule.count({ where }),
    ]);

    return { data, meta: { total, page, perPage, totalPages: Math.ceil(total / perPage) } };
  }

  async getById(id: string) {
    const rule = await this.prisma.pricingRule.findUnique({ where: { id } });
    if (!rule) this.throwNotFound(id);
    return rule;
  }

  async getActiveByKey(ruleKey: string) {
    const rule = await this.prisma.pricingRule.findFirst({
      where: { ruleKey, status: PricingRuleStatus.ACTIVE },
    });
    if (!rule) {
      throw new HttpException(
        { type: 'PRICING_RULE_NOT_FOUND', title: 'Regla no encontrada', status: 404, detail: `No hay regla activa con key ${ruleKey}`, instance: `/api/v1/admin/pricing-rules` },
        HttpStatus.NOT_FOUND,
      );
    }
    return rule;
  }

  async create(dto: CreatePricingRuleDto) {
    await this.validateScope(dto.mode ?? PricingMode.SHARED, dto.routeId);

    // Deactivate any existing ACTIVE rule with same key
    await this.prisma.pricingRule.updateMany({
      where: { ruleKey: dto.ruleKey, status: PricingRuleStatus.ACTIVE },
      data: { status: PricingRuleStatus.HISTORICAL, validTo: new Date() },
    });

    const maxVersion = await this.prisma.pricingRule.aggregate({
      where: { ruleKey: dto.ruleKey },
      _max: { version: true },
    });

    const newVersion = (maxVersion._max.version || 0) + 1;

    const rule = await this.prisma.pricingRule.create({
      data: {
        ruleKey: dto.ruleKey,
        name: dto.name,
        description: dto.description,
        baseFare: dto.baseFare,
        perKmRate: dto.perKmRate,
        perMinuteRate: dto.perMinuteRate,
        minimumFare: dto.minimumFare,
        categoryId: dto.categoryId,
        mode: dto.mode ?? PricingMode.SHARED,
        routeId: dto.routeId,
        ...(dto.perStopFee !== undefined ? { perStopFee: dto.perStopFee } : {}),
        ...(dto.holidayMultiplier !== undefined ? { holidayMultiplier: dto.holidayMultiplier } : {}),
        ...(dto.peakHours !== undefined ? { peakHours: dto.peakHours as unknown as Prisma.InputJsonValue } : {}),
        platformPct: dto.platformPct,
        ...(dto.occupancyMultipliers !== undefined
          ? { occupancyMultipliers: { ...dto.occupancyMultipliers } as unknown as Prisma.InputJsonValue }
          : {}),
        ...(dto.categoryMultiplier !== undefined ? { categoryMultiplier: dto.categoryMultiplier } : {}),
        ...(dto.nightSurchargePct !== undefined ? { nightSurchargePct: dto.nightSurchargePct } : {}),
        ...(dto.airportFee !== undefined ? { airportFee: dto.airportFee } : {}),
        version: newVersion,
        status: PricingRuleStatus.ACTIVE,
        validFrom: new Date(),
      },
    });

    await this.publishUpdated(rule);

    return rule;
  }

  /**
   * PATCH creates a NEW version — never modifies the active one.
   */
  async update(id: string, dto: UpdatePricingRuleDto) {
    const existing = await this.prisma.pricingRule.findUnique({ where: { id } });
    if (!existing) this.throwNotFound(id);

    const mode = dto.mode ?? existing.mode;
    const routeId = dto.routeId ?? existing.routeId;
    await this.validateScope(mode, routeId ?? undefined);

    // Mark old as HISTORICAL
    await this.prisma.pricingRule.update({
      where: { id },
      data: { status: PricingRuleStatus.HISTORICAL, validTo: new Date() },
    });

    const maxVersion = await this.prisma.pricingRule.aggregate({
      where: { ruleKey: existing.ruleKey },
      _max: { version: true },
    });

    const newVersion = (maxVersion._max.version || 0) + 1;

    const newRule = await this.prisma.pricingRule.create({
      data: {
        ruleKey: existing.ruleKey,
        name: dto.name ?? existing.name,
        description: dto.description ?? existing.description,
        baseFare: dto.baseFare ?? existing.baseFare,
        perKmRate: dto.perKmRate ?? existing.perKmRate,
        perMinuteRate: dto.perMinuteRate ?? existing.perMinuteRate,
        minimumFare: dto.minimumFare ?? existing.minimumFare,
        categoryId: dto.categoryId ?? existing.categoryId,
        mode,
        routeId,
        perStopFee: dto.perStopFee ?? existing.perStopFee,
        holidayMultiplier: dto.holidayMultiplier ?? existing.holidayMultiplier,
        peakHours:
          dto.peakHours !== undefined
            ? (dto.peakHours as unknown as Prisma.InputJsonValue)
            : (existing.peakHours ?? Prisma.JsonNull) as Prisma.InputJsonValue | typeof Prisma.JsonNull,
        platformPct: dto.platformPct ?? existing.platformPct,
        occupancyMultipliers:
          dto.occupancyMultipliers !== undefined
            ? ({ ...dto.occupancyMultipliers } as unknown as Prisma.InputJsonValue)
            : (existing.occupancyMultipliers ?? Prisma.JsonNull) as Prisma.InputJsonValue | typeof Prisma.JsonNull,
        categoryMultiplier: dto.categoryMultiplier ?? existing.categoryMultiplier,
        nightSurchargePct: dto.nightSurchargePct ?? existing.nightSurchargePct,
        airportFee: dto.airportFee ?? existing.airportFee,
        version: newVersion,
        status: PricingRuleStatus.ACTIVE,
        validFrom: new Date(),
      },
    });

    await this.publishUpdated(newRule);

    return newRule;
  }

  async getVersionHistory(ruleKey: string) {
    return this.prisma.pricingRule.findMany({
      where: { ruleKey },
      orderBy: { version: 'desc' },
    });
  }

  /** A route-scoped rule must be SHARED and point to an existing route. */
  private async validateScope(mode: PricingMode, routeId?: string): Promise<void> {
    if (!routeId) return;
    if (mode !== PricingMode.SHARED) {
      throw new HttpException(
        { type: 'INVALID_PRICING_SCOPE', title: 'Alcance inválido', status: 422, detail: 'Solo las reglas SHARED pueden asociarse a una ruta', instance: '/api/v1/admin/pricing-rules' },
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    const route = await this.prisma.route.findUnique({ where: { id: routeId }, select: { id: true } });
    if (!route) {
      throw new HttpException(
        { type: 'ROUTE_NOT_FOUND', title: 'Ruta no encontrada', status: 404, detail: `Ruta ${routeId} no encontrada`, instance: '/api/v1/admin/pricing-rules' },
        HttpStatus.NOT_FOUND,
      );
    }
  }

  /** pricing-service invalidates its cached rules on this event. */
  private async publishUpdated(rule: PricingRule): Promise<void> {
    await this.rabbitmq.publish('pricing-rule.updated', {
      ruleId: rule.id,
      ruleKey: rule.ruleKey,
      version: rule.version,
      mode: rule.mode,
      routeId: rule.routeId,
      categoryId: rule.categoryId,
      baseFare: rule.baseFare.toString(),
      perKmRate: rule.perKmRate.toString(),
      perMinuteRate: rule.perMinuteRate.toString(),
      minimumFare: rule.minimumFare.toString(),
    });
  }

  private throwNotFound(id: string): never {
    throw new HttpException(
      { type: 'PRICING_RULE_NOT_FOUND', title: 'Regla no encontrada', status: 404, detail: `Regla de precios ${id} no encontrada`, instance: `/api/v1/admin/pricing-rules/${id}` },
      HttpStatus.NOT_FOUND,
    );
  }
}
