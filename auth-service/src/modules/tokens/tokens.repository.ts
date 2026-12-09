import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@Injectable()
export class TokensRepository {
  constructor(private readonly prisma: PrismaService) {}

  async createFamily(userId: string, role?: string) {
    return this.prisma.refreshTokenFamily.create({
      data: { userId, role: role ?? null },
    });
  }

  async createRefreshToken(data: {
    familyId: string;
    tokenHash: string;
    expiresAt: Date;
  }) {
    return this.prisma.refreshToken.create({ data });
  }

  async findRefreshTokenByHash(tokenHash: string) {
    return this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { family: true },
    });
  }

  async markTokenUsed(id: string) {
    return this.prisma.refreshToken.update({
      where: { id },
      data: { used: true },
    });
  }

  async revokeFamily(familyId: string) {
    return this.prisma.refreshTokenFamily.update({
      where: { id: familyId },
      data: { revoked: true },
    });
  }

  async revokeFamilyTokens(familyId: string) {
    return this.prisma.refreshToken.updateMany({
      where: { familyId },
      data: { used: true },
    });
  }

  async revokeAllFamiliesForUser(userId: string) {
    return this.prisma.refreshTokenFamily.updateMany({
      where: { userId },
      data: { revoked: true },
    });
  }

  async deleteExpiredTokens() {
    return this.prisma.refreshToken.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
  }
}
