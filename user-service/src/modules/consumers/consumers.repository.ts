import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

/** New running average, clamped to the 1..5 rating scale and rounded to 2 decimals. */
export function runningAverage(current: number, count: number, score: number): number {
  const avg = (current * count + score) / (count + 1);
  return Math.round(Math.min(5, Math.max(1, avg)) * 100) / 100;
}

@Injectable()
export class ConsumersRepository {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Applies one received rating to the rated user's running average, exactly
   * once per event key (processed_events ledger in the same transaction).
   */
  async applyRating(
    target: 'DRIVER' | 'CLIENT',
    userId: string,
    score: number,
    eventKey: string,
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const inserted = await tx.processedEvent.createMany({
        data: [{ eventKey }],
        skipDuplicates: true,
      });
      if (inserted.count === 0) return false;

      if (target === 'DRIVER') {
        const p = await tx.driverProfile.findUnique({
          where: { id: userId },
          select: { rating: true, ratingCount: true },
        });
        if (!p) return false;
        await tx.driverProfile.update({
          where: { id: userId },
          data: {
            rating: new Prisma.Decimal(runningAverage(Number(p.rating), p.ratingCount, score).toFixed(2)),
            ratingCount: { increment: 1 },
          },
        });
      } else {
        const p = await tx.clientProfile.findUnique({
          where: { id: userId },
          select: { ratingAsClient: true, ratingCount: true },
        });
        if (!p) return false;
        await tx.clientProfile.update({
          where: { id: userId },
          data: {
            ratingAsClient: new Prisma.Decimal(
              runningAverage(Number(p.ratingAsClient), p.ratingCount, score).toFixed(2),
            ),
            ratingCount: { increment: 1 },
          },
        });
      }
      return true;
    });
  }

  async setAccountStatus(userId: string, status: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.clientProfile.updateMany({ where: { id: userId }, data: { accountStatus: status } }),
      this.prisma.driverProfile.updateMany({ where: { id: userId }, data: { accountStatus: status } }),
    ]);
  }

  isDriver(userId: string): Promise<boolean> {
    return this.prisma.driverProfile
      .count({ where: { id: userId } })
      .then((n) => n > 0);
  }
}
