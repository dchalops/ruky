import { Injectable, Logger } from '@nestjs/common';
import { DriverDocType, DriverDocument } from '@prisma/client';
import { randomUUID } from 'crypto';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { badRequest, conflict, notFound } from '../../common/errors';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import {
  DOCUMENT_MIMES,
  FileStorageService,
} from '../../infrastructure/storage/file-storage.service';
import {
  DOCUMENT_FILE_PATH,
  SignedUrlService,
} from '../../infrastructure/storage/signed-url.service';
import { IdentityService } from '../profiles/identity.service';
import { AvailabilityService } from './availability.service';
import { DocumentsRepository } from './documents.repository';
import { KycService, KycTransition } from './kyc.service';
import { effectiveDocStatus, latestPerType } from './kyc.policy';
import { ReviewDocumentDto } from './dto/driver.dto';

const DOC_TYPES = new Set<string>(Object.values(DriverDocType));

@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly identity: IdentityService,
    private readonly docs: DocumentsRepository,
    private readonly kyc: KycService,
    private readonly availability: AvailabilityService,
    private readonly storage: FileStorageService,
    private readonly signer: SignedUrlService,
    private readonly rabbitmq: RabbitMQService,
  ) {}

  /** ruky_driver `DriverDocument.fromJson` + admin-web `DriverDocument` contract. */
  toDto(d: DriverDocument) {
    return {
      id: d.id,
      driverId: d.driverId,
      type: d.type,
      status: effectiveDocStatus(d),
      fileUrl: this.signer.documentUrl(d.id),
      mimeType: d.mimeType,
      sizeBytes: d.sizeBytes,
      rejectionReason: d.status === 'REJECTED' ? d.reviewNote : null,
      reviewNote: d.reviewNote,
      reviewedBy: d.reviewedBy,
      uploadedAt: d.uploadedAt.toISOString(),
      reviewedAt: d.reviewedAt?.toISOString() ?? null,
      expiresAt: d.expiryDate ? d.expiryDate.toISOString().slice(0, 10) : null,
    };
  }

  /** Latest document per type (older uploads of the same type are history). */
  async listLatest(driverId: string) {
    const rows = await this.docs.listForDriver(driverId);
    const latest = [...latestPerType(rows).values()].sort(
      (a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime(),
    );
    return latest.map((d) => this.toDto(d));
  }

  async listMine(user: AuthUser) {
    await this.identity.ensureDriver(user);
    return this.listLatest(user.userId);
  }

  async upload(
    user: AuthUser,
    input: { type?: string; expiryDate?: string; buffer?: Buffer },
  ) {
    const type = (input.type || '').trim().toUpperCase();
    if (!DOC_TYPES.has(type)) {
      throw badRequest(
        'DOCUMENT_INVALID_TYPE',
        `Tipo de documento inválido. Valores: ${[...DOC_TYPES].join(', ')}`,
      );
    }
    let expiryDate: Date | null = null;
    if (input.expiryDate) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(input.expiryDate)) {
        throw badRequest('INVALID_EXPIRY_DATE', 'expiryDate debe tener formato YYYY-MM-DD');
      }
      expiryDate = new Date(`${input.expiryDate}T00:00:00Z`);
    }
    if (!input.buffer) {
      throw badRequest('FILE_REQUIRED', 'Falta el archivo en el campo "file"');
    }

    await this.identity.ensureDriver(user);
    const latest = latestPerType(await this.docs.listForDriver(user.userId)).get(type as DriverDocType);
    if (latest && latest.status === 'PENDING') {
      throw conflict('DOCUMENT_PENDING_REVIEW', 'Ya hay un documento de este tipo en revisión');
    }
    if (latest && effectiveDocStatus(latest) === 'APPROVED') {
      throw conflict('DOCUMENT_ALREADY_APPROVED', 'Este documento ya fue aprobado');
    }

    const stored = await this.storage.save('documents', input.buffer, DOCUMENT_MIMES, user.userId);
    const id = randomUUID();
    const doc = await this.docs.create({
      id,
      driverId: user.userId,
      type: type as DriverDocType,
      fileUrl: DOCUMENT_FILE_PATH(id),
      storageKey: stored.key,
      mimeType: stored.mimeType,
      sizeBytes: stored.sizeBytes,
      expiryDate,
    });
    await this.rabbitmq.publish('driver.document_uploaded', {
      driverId: user.userId,
      documentId: doc.id,
      type: doc.type,
    });
    await this.afterKycChange(user.userId, await this.kyc.recompute(user.userId));
    return this.toDto(doc);
  }

  async getById(id: string) {
    const doc = await this.docs.findById(id);
    if (!doc) throw notFound('DOCUMENT_NOT_FOUND', 'Documento no encontrado');
    return doc;
  }

  async review(driverId: string, documentId: string, input: ReviewDocumentDto, reviewer: AuthUser) {
    const doc = await this.getById(documentId);
    if (doc.driverId !== driverId) throw notFound('DOCUMENT_NOT_FOUND', 'Documento no encontrado');
    if (doc.status === input.status) {
      throw conflict('DOCUMENT_ALREADY_REVIEWED', `El documento ya está en estado ${input.status}`);
    }
    const updated = await this.docs.review(documentId, {
      status: input.status,
      reviewedBy: reviewer.userId,
      reviewNote: input.reason?.trim() || null,
      ...(input.expiryDate ? { expiryDate: new Date(`${input.expiryDate}T00:00:00Z`) } : {}),
    });
    await this.rabbitmq.publish('driver.document_reviewed', {
      driverId,
      documentId,
      type: updated.type,
      status: updated.status,
      reason: updated.reviewNote,
      reviewedBy: reviewer.userId,
    });
    await this.afterKycChange(driverId, await this.kyc.recompute(driverId, reviewer.userId));
    return this.toDto(updated);
  }

  /** Losing KYC approval takes the driver out of dispatch immediately. */
  async afterKycChange(driverId: string, t: KycTransition): Promise<void> {
    if (t.changed && t.previous === 'APPROVED' && t.current !== 'APPROVED') {
      await this.availability.setOffline(driverId, 'KYC_REVOKED');
    }
  }

  async readFile(doc: DriverDocument): Promise<Buffer> {
    return this.storage.read(doc.storageKey);
  }
}
