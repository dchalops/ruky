import { Injectable } from '@nestjs/common';
import { Prisma, RouteStatus } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

/** Relations loaded for every route read (category + stop count). */
const summaryInclude = {
  category: true,
  _count: { select: { stops: true } },
} satisfies Prisma.RouteInclude;

/** Detail read: also the ordered stops. */
const detailInclude = {
  ...summaryInclude,
  stops: { orderBy: { sequence: 'asc' } },
} satisfies Prisma.RouteInclude;

@Injectable()
export class RoutesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: Prisma.RouteCreateInput) {
    return this.prisma.route.create({ data, include: { category: true } });
  }

  async findById(id: string) {
    return this.prisma.route.findUnique({
      where: { id },
      include: { category: true },
    });
  }

  async findByIdWithStops(id: string) {
    return this.prisma.route.findUnique({
      where: { id },
      include: detailInclude,
    });
  }

  async findMany(params: {
    where?: Prisma.RouteWhereInput;
    skip?: number;
    take?: number;
    orderBy?: Prisma.RouteOrderByWithRelationInput;
  }) {
    const [data, total] = await this.prisma.$transaction([
      this.prisma.route.findMany({
        ...params,
        include: summaryInclude,
      }),
      this.prisma.route.count({ where: params.where }),
    ]);
    return { data, total };
  }

  async findByIds(ids: string[]) {
    return this.prisma.route.findMany({
      where: { id: { in: ids } },
      include: summaryInclude,
    });
  }

  async update(id: string, data: Prisma.RouteUpdateInput) {
    return this.prisma.route.update({
      where: { id },
      data,
      include: { category: true },
    });
  }

  async delete(id: string) {
    return this.prisma.route.delete({ where: { id } });
  }

  async countByStatus(status: RouteStatus): Promise<number> {
    return this.prisma.route.count({ where: { status } });
  }
}
