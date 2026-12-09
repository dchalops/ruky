import { Injectable } from '@nestjs/common';
import { ClientProfile, DriverProfile, Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

export interface IdentitySeed {
  firstName?: string;
  lastName?: string;
  phone?: string;
  email?: string | null;
  avatarUrl?: string | null;
  accountStatus?: string;
  identitySyncedAt?: Date | null;
}

/** Persistence for client_profiles / driver_profiles. */
@Injectable()
export class ProfilesRepository {
  constructor(private readonly prisma: PrismaService) {}

  // ── clients ──
  findClient(id: string): Promise<ClientProfile | null> {
    return this.prisma.clientProfile.findUnique({ where: { id } });
  }

  /** Insert-if-absent (concurrent first requests must not fail). */
  async createClientIfAbsent(id: string, seed: IdentitySeed): Promise<ClientProfile> {
    return this.prisma.clientProfile.upsert({
      where: { id },
      create: { id, ...this.seedData(seed) },
      update: {},
    });
  }

  updateClient(id: string, data: Prisma.ClientProfileUpdateInput): Promise<ClientProfile> {
    return this.prisma.clientProfile.update({ where: { id }, data });
  }

  // ── drivers ──
  findDriver(id: string): Promise<DriverProfile | null> {
    return this.prisma.driverProfile.findUnique({ where: { id } });
  }

  async createDriverIfAbsent(id: string, seed: IdentitySeed): Promise<DriverProfile> {
    return this.prisma.driverProfile.upsert({
      where: { id },
      create: { id, ...this.seedData(seed) },
      update: {},
    });
  }

  updateDriver(id: string, data: Prisma.DriverProfileUpdateInput): Promise<DriverProfile> {
    return this.prisma.driverProfile.update({ where: { id }, data });
  }

  private seedData(seed: IdentitySeed) {
    return {
      firstName: seed.firstName ?? '',
      lastName: seed.lastName ?? '',
      phone: seed.phone ?? '',
      email: seed.email ?? null,
      avatarUrl: seed.avatarUrl ?? null,
      accountStatus: seed.accountStatus ?? 'ACTIVE',
      identitySyncedAt: seed.identitySyncedAt ?? null,
    };
  }
}
