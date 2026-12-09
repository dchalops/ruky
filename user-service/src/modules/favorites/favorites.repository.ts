import { Injectable } from '@nestjs/common';
import { FavoriteLocation, Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@Injectable()
export class FavoritesRepository {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string): Promise<FavoriteLocation[]> {
    return this.prisma.favoriteLocation.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    });
  }

  count(userId: string): Promise<number> {
    return this.prisma.favoriteLocation.count({ where: { userId } });
  }

  create(
    userId: string,
    data: { label: string; address: string; lat: number; lng: number },
  ): Promise<FavoriteLocation> {
    return this.prisma.favoriteLocation.create({
      data: {
        userId,
        label: data.label,
        address: data.address,
        latitude: new Prisma.Decimal(data.lat.toFixed(6)),
        longitude: new Prisma.Decimal(data.lng.toFixed(6)),
      },
    });
  }

  async deleteOwned(userId: string, id: string): Promise<boolean> {
    const res = await this.prisma.favoriteLocation.deleteMany({ where: { id, userId } });
    return res.count > 0;
  }
}
