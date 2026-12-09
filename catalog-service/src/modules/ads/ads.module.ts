import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Injectable,
  Module,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsISO8601, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

export const AD_PLACEMENTS = ['HOME_BANNER', 'TRIPS_BANNER', 'DRIVER_HOME'] as const;
export type AdPlacement = (typeof AD_PLACEMENTS)[number];

export class AdDto {
  @IsString()
  @MaxLength(120)
  title!: string;

  @IsString()
  @MaxLength(120)
  advertiser!: string;

  @IsString()
  @MaxLength(500)
  imageUrl!: string;

  /** Optional MP4 (POST /admin/uploads): the banner plays it muted; imageUrl is its poster. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  videoUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  linkUrl?: string | null;

  @IsIn(AD_PLACEMENTS as unknown as string[])
  placement!: AdPlacement;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  priority?: number;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsISO8601()
  startsAt?: string | null;

  @IsOptional()
  @IsISO8601()
  endsAt?: string | null;
}

/** Link the ad opens: web page or WhatsApp (https/http/wa.me/tel). */
function validLink(url?: string | null): string | null {
  const v = url?.trim();
  if (!v) return null;
  if (!/^(https?:\/\/|tel:)/i.test(v)) {
    throw new BadRequestException({
      type: 'INVALID_LINK',
      message: 'El enlace debe empezar con https:// (página o https://wa.me/593…) o tel:',
    });
  }
  return v;
}

/** Promo video file: one we host (/uploads/…) or an https URL. */
function validVideo(url?: string | null): string | null {
  const v = url?.trim();
  if (!v) return null;
  if (!/^(https:\/\/|\/uploads\/)/i.test(v)) {
    throw new BadRequestException({ type: 'INVALID_VIDEO', message: 'El video debe subirse desde el panel' });
  }
  return v;
}

@Injectable()
export class AdsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Active ads of a placement now, highest priority first, then random. */
  async active(placement: string) {
    const now = new Date();
    const ads = await this.prisma.ad.findMany({
      where: {
        placement,
        active: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
        ],
      },
      orderBy: { priority: 'desc' },
      take: 10,
    });
    // Same priority → shuffle so every advertiser gets impressions.
    return ads
      .map((a) => ({ a, r: Math.random() }))
      .sort((x, y) => y.a.priority - x.a.priority || x.r - y.r)
      .map(({ a }) => ({
        id: a.id,
        title: a.title,
        advertiser: a.advertiser,
        imageUrl: a.imageUrl,
        videoUrl: a.videoUrl,
        linkUrl: a.linkUrl,
      }));
  }

  async count(id: string, field: 'impressions' | 'clicks') {
    try {
      await this.prisma.ad.update({ where: { id }, data: { [field]: { increment: 1 } } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Anuncio no encontrado');
      }
      throw error;
    }
  }

  list() {
    return this.prisma.ad.findMany({ orderBy: [{ active: 'desc' }, { createdAt: 'desc' }] });
  }

  create(dto: AdDto) {
    const videoUrl = validVideo(dto.videoUrl);
    return this.prisma.ad.create({
      data: {
        title: dto.title.trim(),
        advertiser: dto.advertiser.trim(),
        imageUrl: dto.imageUrl.trim(),
        videoUrl,
        linkUrl: validLink(dto.linkUrl),
        placement: dto.placement,
        priority: dto.priority ?? 0,
        active: dto.active ?? true,
        startsAt: dto.startsAt ? new Date(dto.startsAt) : null,
        endsAt: dto.endsAt ? new Date(dto.endsAt) : null,
      },
    });
  }

  async update(id: string, dto: Partial<AdDto>) {
    const exists = await this.prisma.ad.findUnique({ where: { id } });
    if (!exists) throw new NotFoundException('Anuncio no encontrado');
    const videoUrl = dto.videoUrl !== undefined ? validVideo(dto.videoUrl) : exists.videoUrl;
    return this.prisma.ad.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.advertiser !== undefined ? { advertiser: dto.advertiser.trim() } : {}),
        ...(dto.imageUrl !== undefined ? { imageUrl: dto.imageUrl.trim() } : {}),
        ...(dto.videoUrl !== undefined ? { videoUrl } : {}),
        ...(dto.linkUrl !== undefined ? { linkUrl: validLink(dto.linkUrl) } : {}),
        ...(dto.placement !== undefined ? { placement: dto.placement } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
        ...(dto.startsAt !== undefined ? { startsAt: dto.startsAt ? new Date(dto.startsAt) : null } : {}),
        ...(dto.endsAt !== undefined ? { endsAt: dto.endsAt ? new Date(dto.endsAt) : null } : {}),
      },
    });
  }
}

/** Apps (any signed-in user): ads to show and their counters. */
@Controller('api/v1/ads')
export class AdsPublicController {
  constructor(private readonly ads: AdsService) {}

  /** ?placement=HOME_BANNER → {data: [{id, title, advertiser, imageUrl, videoUrl, linkUrl}]} */
  @Get()
  async list(@Query('placement') placement: string) {
    if (!(AD_PLACEMENTS as readonly string[]).includes(placement)) return { data: [] };
    return { data: await this.ads.active(placement) };
  }

  @Post(':id/impression')
  @HttpCode(HttpStatus.NO_CONTENT)
  impression(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.ads.count(id, 'impressions');
  }

  @Post(':id/click')
  @HttpCode(HttpStatus.NO_CONTENT)
  click(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.ads.count(id, 'clicks');
  }
}

/** Panel → Publicidad. Images go through POST /admin/uploads. */
@Controller('api/v1/admin/ads')
@Roles('ADMIN', 'SUPER_ADMIN')
export class AdsAdminController {
  constructor(private readonly ads: AdsService) {}

  @Get()
  async list() {
    return { data: await this.ads.list() };
  }

  @Post()
  create(@Body() dto: AdDto) {
    return this.ads.create(dto);
  }

  @Patch(':id')
  update(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: Partial<AdDto>) {
    return this.ads.update(id, dto);
  }
}

@Module({
  controllers: [AdsPublicController, AdsAdminController],
  providers: [AdsService, PrismaService],
})
export class AdsModule {}
