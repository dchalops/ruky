import { Injectable } from '@nestjs/common';
import { OtpPurpose } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@Injectable()
export class OtpRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: {
    userId: string;
    codeHash: string;
    purpose: OtpPurpose;
    expiresAt: Date;
  }) {
    return this.prisma.otpCode.create({ data });
  }

  async findLatestValid(userId: string, purpose: OtpPurpose) {
    return this.prisma.otpCode.findFirst({
      where: {
        userId,
        purpose,
        verified: false,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async incrementAttempts(id: string) {
    return this.prisma.otpCode.update({
      where: { id },
      data: { attempts: { increment: 1 } },
    });
  }

  async markVerified(id: string) {
    return this.prisma.otpCode.update({
      where: { id },
      data: { verified: true },
    });
  }

  async countRecentByUser(userId: string, purpose: OtpPurpose, windowStart: Date): Promise<number> {
    return this.prisma.otpCode.count({
      where: {
        userId,
        purpose,
        createdAt: { gte: windowStart },
      },
    });
  }
}
