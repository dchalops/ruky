import { Injectable } from '@nestjs/common';
import { FavoriteLocation } from '@prisma/client';
import { conflict, notFound } from '../../common/errors';
import { FavoritesRepository } from './favorites.repository';
import { CreateFavoriteDto } from './dto/favorite.dto';

export const MAX_FAVORITES = 20;

@Injectable()
export class FavoritesService {
  constructor(private readonly repo: FavoritesRepository) {}

  static toDto(f: FavoriteLocation) {
    return {
      id: f.id,
      label: f.label,
      address: f.address,
      lat: Number(f.latitude),
      lng: Number(f.longitude),
      createdAt: f.createdAt.toISOString(),
    };
  }

  async list(userId: string) {
    const rows = await this.repo.list(userId);
    return { data: rows.map(FavoritesService.toDto) };
  }

  async create(userId: string, dto: CreateFavoriteDto) {
    if ((await this.repo.count(userId)) >= MAX_FAVORITES) {
      throw conflict('FAVORITES_LIMIT', `Máximo ${MAX_FAVORITES} ubicaciones favoritas`);
    }
    const row = await this.repo.create(userId, {
      label: dto.label.trim(),
      address: dto.address.trim(),
      lat: dto.lat,
      lng: dto.lng,
    });
    return FavoritesService.toDto(row);
  }

  async remove(userId: string, id: string): Promise<void> {
    if (!(await this.repo.deleteOwned(userId, id))) {
      throw notFound('FAVORITE_NOT_FOUND', 'Ubicación favorita no encontrada');
    }
  }
}
