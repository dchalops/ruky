import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DriverDocType, KycRecord, KycStatus } from '@prisma/client';
import { conflict } from '../../common/errors';
import { CatalogClient } from '../../clients/catalog.client';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { DocumentsRepository } from './documents.repository';
import {
  computeKycStatus,
  effectiveDocStatus,
  expiredRequiredTypes,
  latestPerType,
  parseRequiredTypes,
} from './kyc.policy';

export interface KycTransition {
  previous: KycStatus;
  current: KycStatus;
  changed: boolean;
}

@Injectable()
export class KycService {
  /** Fallback (env REQUIRED_DRIVER_DOCUMENTS) when catalog has no parameter. */
  readonly requiredTypes: DriverDocType[];
  private requiredCache?: { types: DriverDocType[]; at: number };

  constructor(
    private readonly docs: DocumentsRepository,
    private readonly rabbitmq: RabbitMQService,
    config: ConfigService,
    private readonly catalog?: CatalogClient,
  ) {
    this.requiredTypes = parseRequiredTypes(config.get<string>('REQUIRED_DRIVER_DOCUMENTS'));
  }

  /**
   * Documents a driver must have APPROVED: catalog parameter
   * DRIVER_REQUIRED_DOCUMENTS (panel → Configuración, cached 1 min), else
   * REQUIRED_DRIVER_DOCUMENTS. The other types are optional uploads.
   */
  async required(): Promise<DriverDocType[]> {
    if (this.requiredCache && Date.now() - this.requiredCache.at < 60_000) return this.requiredCache.types;
    const raw = await this.catalog?.systemParameter('DRIVER_REQUIRED_DOCUMENTS');
    const types = raw ? parseRequiredTypes(raw) : this.requiredTypes;
    this.requiredCache = { types, at: Date.now() };
    return types;
  }

  async getStatus(driverId: string): Promise<KycStatus> {
    return (await this.docs.findKyc(driverId))?.status ?? 'PENDING';
  }

  async expiredRequiredDocuments(driverId: string): Promise<DriverDocType[]> {
    return expiredRequiredTypes(await this.docs.listForDriver(driverId), await this.required());
  }

  /** Full KYC view (GET .../kyc). */
  async getView(driverId: string) {
    const [record, docs, required] = await Promise.all([
      this.docs.findKyc(driverId),
      this.docs.listForDriver(driverId),
      this.required(),
    ]);
    const latest = latestPerType(docs);
    return {
      driverId,
      status: record?.status ?? 'PENDING',
      reviewedBy: record?.reviewedBy ?? null,
      note: record?.note ?? null,
      requiredDocuments: required.map((type) => {
        const d = latest.get(type);
        return { type, status: d ? effectiveDocStatus(d) : 'NOT_UPLOADED', documentId: d?.id ?? null };
      }),
      createdAt: record?.createdAt.toISOString() ?? null,
      updatedAt: record?.updatedAt.toISOString() ?? null,
    };
  }

  /** Re-derives KYC from the documents after an upload / review. */
  async recompute(driverId: string, actorId: string | null = null): Promise<KycTransition> {
    const [record, docs, required] = await Promise.all([
      this.docs.findKyc(driverId),
      this.docs.listForDriver(driverId),
      this.required(),
    ]);
    const previous = record?.status ?? 'PENDING';
    const current = computeKycStatus(docs, required);
    if (!record || previous !== current) {
      const saved = await this.docs.upsertKyc(driverId, {
        status: current,
        reviewedBy: actorId,
        note: null,
      });
      if (previous !== current) await this.announce(saved, previous, actorId);
    }
    return { previous, current, changed: previous !== current };
  }

  /** Manual decision by staff (overrides the derived status until documents change). */
  async review(driverId: string, status: 'APPROVED' | 'REJECTED', note: string | null, actorId: string) {
    const record = await this.docs.findKyc(driverId);
    const previous = record?.status ?? 'PENDING';
    if (previous === status) {
      throw conflict('KYC_ALREADY_REVIEWED', `El KYC del conductor ya está en estado ${status}`);
    }
    const saved = await this.docs.upsertKyc(driverId, { status, reviewedBy: actorId, note });
    await this.announce(saved, previous, actorId);
    return { previous, current: status, changed: true } satisfies KycTransition;
  }

  private async announce(record: KycRecord, previous: KycStatus, actorId: string | null) {
    await this.rabbitmq.publish('driver.kyc_status_changed', {
      driverId: record.userId,
      oldStatus: previous,
      newStatus: record.status,
      reviewedBy: actorId,
      note: record.note,
    });
  }
}
