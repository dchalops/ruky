import { Injectable, HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { CacheService } from '../../infrastructure/redis/cache.service';

@Injectable()
export class ServiceCategoriesService {
  private readonly cacheTtl: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
    private readonly config: ConfigService,
  ) {
    this.cacheTtl = this.config.getOrThrow<number>('CACHE_CATEGORIES_TTL');
  }

  async listPublic() {
    return this.cache.getOrSet('categories:public', this.cacheTtl, async () => {
      return this.prisma.serviceCategory.findMany({
        where: { active: true },
        orderBy: { name: 'asc' },
      });
    });
  }

  async listAll() {
    return this.prisma.serviceCategory.findMany({ orderBy: { name: 'asc' } });
  }

  async create(data: { name: string; description?: string; icon?: string }) {
    const existing = await this.prisma.serviceCategory.findUnique({ where: { name: data.name } });
    if (existing) {
      throw new HttpException(
        { type: 'CATEGORY_EXISTS', title: 'Categoría duplicada', status: 409, detail: `Categoría '${data.name}' ya existe`, instance: '/api/v1/admin/service-categories' },
        HttpStatus.CONFLICT,
      );
    }

    const cat = await this.prisma.serviceCategory.create({ data });
    await this.cache.invalidate('categories:*');
    return cat;
  }

  async update(id: string, data: { name?: string; description?: string; icon?: string; active?: boolean }) {
    const existing = await this.prisma.serviceCategory.findUnique({ where: { id } });
    if (!existing) {
      throw new HttpException(
        { type: 'CATEGORY_NOT_FOUND', title: 'Categoría no encontrada', status: 404, detail: `Categoría ${id} no encontrada`, instance: `/api/v1/admin/service-categories/${id}` },
        HttpStatus.NOT_FOUND,
      );
    }

    const cat = await this.prisma.serviceCategory.update({ where: { id }, data });
    await this.cache.invalidate('categories:*');
    return cat;
  }
}
