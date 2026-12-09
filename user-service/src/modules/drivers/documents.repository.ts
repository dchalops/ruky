import { Injectable } from '@nestjs/common';
import {
  DocReviewStatus,
  DriverDocType,
  DriverDocument,
  KycRecord,
  KycStatus,
} from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

@Injectable()
export class DocumentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  listForDriver(driverId: string): Promise<DriverDocument[]> {
    return this.prisma.driverDocument.findMany({
      where: { driverId },
      orderBy: { uploadedAt: 'desc' },
    });
  }

  findById(id: string): Promise<DriverDocument | null> {
    return this.prisma.driverDocument.findUnique({ where: { id } });
  }

  create(data: {
    id: string;
    driverId: string;
    type: DriverDocType;
    fileUrl: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    expiryDate: Date | null;
  }): Promise<DriverDocument> {
    return this.prisma.driverDocument.create({ data });
  }

  review(
    id: string,
    data: {
      status: DocReviewStatus;
      reviewedBy: string;
      reviewNote: string | null;
      expiryDate?: Date;
    },
  ): Promise<DriverDocument> {
    return this.prisma.driverDocument.update({
      where: { id },
      data: { ...data, reviewedAt: new Date() },
    });
  }

  // ── KYC record (one per driver) ──
  findKyc(driverId: string): Promise<KycRecord | null> {
    return this.prisma.kycRecord.findUnique({ where: { userId: driverId } });
  }

  upsertKyc(
    driverId: string,
    data: { status: KycStatus; reviewedBy?: string | null; note?: string | null },
  ): Promise<KycRecord> {
    return this.prisma.kycRecord.upsert({
      where: { userId: driverId },
      create: { userId: driverId, ...data },
      update: data,
    });
  }
}
