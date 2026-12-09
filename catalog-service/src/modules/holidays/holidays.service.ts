import { Injectable, HttpException, HttpStatus } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@Injectable()
export class HolidaysService {
  constructor(private readonly prisma: PrismaService) {}

  async list(year?: number) {
    const where: Record<string, unknown> = {};
    if (year) {
      where['date'] = {
        gte: new Date(`${year}-01-01`),
        lte: new Date(`${year}-12-31`),
      };
    }
    return this.prisma.holiday.findMany({ where, orderBy: { date: 'asc' } });
  }

  async create(data: { name: string; date: string; recurring?: boolean }) {
    return this.prisma.holiday.create({
      data: {
        name: data.name,
        date: new Date(data.date),
        recurring: data.recurring || false,
      },
    });
  }

  async delete(id: string) {
    const existing = await this.prisma.holiday.findUnique({ where: { id } });
    if (!existing) {
      throw new HttpException(
        { type: 'HOLIDAY_NOT_FOUND', title: 'Feriado no encontrado', status: 404, detail: `Feriado ${id} no encontrado`, instance: `/api/v1/admin/holidays/${id}` },
        HttpStatus.NOT_FOUND,
      );
    }
    await this.prisma.holiday.delete({ where: { id } });
  }
}
