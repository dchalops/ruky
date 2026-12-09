import { Injectable } from '@nestjs/common';
import { DriverOnlineStatus, DriverProfile, KycRecord, Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

export type DriverWithKyc = DriverProfile & { kyc: KycRecord | null };

export interface DriverListFilter {
  page: number;
  limit: number;
  search?: string;
  status?: 'ACTIVE' | 'SUSPENDED' | 'INACTIVE';
  kycStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';
  onlineStatus?: DriverOnlineStatus;
  sortField?: 'firstName' | 'lastName' | 'rating' | 'totalTrips' | 'createdAt';
  sortDir?: 'asc' | 'desc';
}

@Injectable()
export class DriversRepository {
  constructor(private readonly prisma: PrismaService) {}

  findWithKyc(id: string): Promise<DriverWithKyc | null> {
    return this.prisma.driverProfile.findUnique({ where: { id }, include: { kyc: true } });
  }

  update(id: string, data: Prisma.DriverProfileUpdateInput): Promise<DriverProfile> {
    return this.prisma.driverProfile.update({ where: { id }, data });
  }

  /**
   * Conditional status transition (compare-and-set) so concurrent events
   * (e.g. location offline vs. driver going online) never clobber each other.
   */
  async transitionStatus(
    id: string,
    from: DriverOnlineStatus[],
    data: { status: DriverOnlineStatus; onlineSince: Date | null },
  ): Promise<boolean> {
    const res = await this.prisma.driverProfile.updateMany({
      where: { id, status: { in: from } },
      data,
    });
    return res.count > 0;
  }

  countByStatus(status: DriverOnlineStatus): Promise<number> {
    return this.prisma.driverProfile.count({ where: { status, anonymizedAt: null } });
  }

  async list(filter: DriverListFilter): Promise<{ rows: DriverWithKyc[]; total: number }> {
    const and: Prisma.DriverProfileWhereInput[] = [{ anonymizedAt: null }];

    if (filter.search) {
      const q = filter.search.trim();
      and.push({
        OR: [
          { firstName: { contains: q, mode: 'insensitive' } },
          { lastName: { contains: q, mode: 'insensitive' } },
          { email: { contains: q, mode: 'insensitive' } },
          { phone: { contains: q } },
          { licenseNumber: { contains: q, mode: 'insensitive' } },
        ],
      });
    }
    if (filter.status === 'ACTIVE') {
      and.push({ accountStatus: 'ACTIVE', deletionRequestedAt: null });
    } else if (filter.status === 'SUSPENDED') {
      and.push({ accountStatus: 'SUSPENDED' });
    } else if (filter.status === 'INACTIVE') {
      and.push({
        OR: [
          { accountStatus: { notIn: ['ACTIVE', 'SUSPENDED'] } },
          { accountStatus: 'ACTIVE', deletionRequestedAt: { not: null } },
        ],
      });
    }
    if (filter.kycStatus === 'PENDING') {
      and.push({ OR: [{ kyc: null }, { kyc: { status: 'PENDING' } }] });
    } else if (filter.kycStatus) {
      and.push({ kyc: { status: filter.kycStatus } });
    }
    if (filter.onlineStatus) {
      and.push({ status: filter.onlineStatus });
    }

    const where: Prisma.DriverProfileWhereInput = { AND: and };
    const orderBy: Prisma.DriverProfileOrderByWithRelationInput = {
      [filter.sortField ?? 'createdAt']: filter.sortDir ?? 'desc',
    };

    const [rows, total] = await this.prisma.$transaction([
      this.prisma.driverProfile.findMany({
        where,
        include: { kyc: true },
        orderBy,
        skip: (filter.page - 1) * filter.limit,
        take: filter.limit,
      }),
      this.prisma.driverProfile.count({ where }),
    ]);
    return { rows, total };
  }

  /** Drivers in the given operational states (access sweep). */
  findByStatuses(statuses: DriverOnlineStatus[]): Promise<DriverProfile[]> {
    return this.prisma.driverProfile.findMany({ where: { status: { in: statuses } } });
  }
}
