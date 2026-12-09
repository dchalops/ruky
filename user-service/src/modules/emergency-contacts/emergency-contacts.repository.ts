import { Injectable } from '@nestjs/common';
import { EmergencyContact } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@Injectable()
export class EmergencyContactsRepository {
  constructor(private readonly prisma: PrismaService) {}

  list(userId: string): Promise<EmergencyContact[]> {
    return this.prisma.emergencyContact.findMany({
      where: { userId },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    });
  }

  count(userId: string): Promise<number> {
    return this.prisma.emergencyContact.count({ where: { userId } });
  }

  findOwned(userId: string, id: string): Promise<EmergencyContact | null> {
    return this.prisma.emergencyContact.findFirst({ where: { id, userId } });
  }

  /** Creates the contact; when primary, demotes the others atomically. */
  async create(
    userId: string,
    data: { name: string; phone: string; relationship: string | null; isPrimary: boolean },
  ): Promise<EmergencyContact> {
    return this.prisma.$transaction(async (tx) => {
      if (data.isPrimary) {
        await tx.emergencyContact.updateMany({
          where: { userId, isPrimary: true },
          data: { isPrimary: false },
        });
      }
      return tx.emergencyContact.create({ data: { userId, ...data } });
    });
  }

  /** Updates the contact; becoming primary demotes the others atomically. */
  async update(
    contact: EmergencyContact,
    data: { name?: string; phone?: string; relationship?: string | null; isPrimary?: boolean },
  ): Promise<EmergencyContact> {
    return this.prisma.$transaction(async (tx) => {
      if (data.isPrimary && !contact.isPrimary) {
        await tx.emergencyContact.updateMany({
          where: { userId: contact.userId, isPrimary: true },
          data: { isPrimary: false },
        });
      }
      return tx.emergencyContact.update({ where: { id: contact.id }, data });
    });
  }

  /** Deletes the contact; if it was primary, promotes the oldest remaining one. */
  async delete(contact: EmergencyContact): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.emergencyContact.delete({ where: { id: contact.id } });
      if (contact.isPrimary) {
        const next = await tx.emergencyContact.findFirst({
          where: { userId: contact.userId },
          orderBy: { createdAt: 'asc' },
        });
        if (next) {
          await tx.emergencyContact.update({ where: { id: next.id }, data: { isPrimary: true } });
        }
      }
    });
  }
}
