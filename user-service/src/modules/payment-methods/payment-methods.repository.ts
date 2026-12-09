import { Injectable } from '@nestjs/common';
import { PaymentGateway, PaymentMethodToken } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@Injectable()
export class PaymentMethodsRepository {
  constructor(private readonly prisma: PrismaService) {}

  listActive(userId: string): Promise<PaymentMethodToken[]> {
    return this.prisma.paymentMethodToken.findMany({
      where: { userId, deletedAt: null },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
  }

  findActiveOwned(userId: string, id: string): Promise<PaymentMethodToken | null> {
    return this.prisma.paymentMethodToken.findFirst({ where: { id, userId, deletedAt: null } });
  }

  async create(
    userId: string,
    data: {
      gateway: PaymentGateway;
      token: string;
      last4: string | null;
      brand: string | null;
      expMonth: number | null;
      expYear: number | null;
      isDefault: boolean;
    },
  ): Promise<PaymentMethodToken> {
    return this.prisma.$transaction(async (tx) => {
      const activeCount = await tx.paymentMethodToken.count({ where: { userId, deletedAt: null } });
      const isDefault = data.isDefault || activeCount === 0;
      if (isDefault) {
        await tx.paymentMethodToken.updateMany({
          where: { userId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.paymentMethodToken.create({ data: { userId, ...data, isDefault } });
    });
  }

  async setDefault(userId: string, id: string): Promise<PaymentMethodToken> {
    return this.prisma.$transaction(async (tx) => {
      await tx.paymentMethodToken.updateMany({
        where: { userId, isDefault: true },
        data: { isDefault: false },
      });
      return tx.paymentMethodToken.update({ where: { id }, data: { isDefault: true } });
    });
  }

  /** Soft delete; promotes the oldest remaining method when the default is removed. */
  async softDelete(method: PaymentMethodToken): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.paymentMethodToken.update({
        where: { id: method.id },
        data: { deletedAt: new Date(), isDefault: false },
      });
      if (method.isDefault) {
        const next = await tx.paymentMethodToken.findFirst({
          where: { userId: method.userId, deletedAt: null },
          orderBy: { createdAt: 'asc' },
        });
        if (next) {
          await tx.paymentMethodToken.update({ where: { id: next.id }, data: { isDefault: true } });
        }
      }
    });
  }
}
