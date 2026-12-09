import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/** Records PII access by staff roles in pii_access_log (docs/05-seguridad §6E). */
@Injectable()
export class PiiAuditService {
  private readonly logger = new Logger(PiiAuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async log(params: {
    userId: string;
    accessedBy: string;
    resource: string;
    action: 'view' | 'review' | 'download' | 'update';
    ip?: string;
  }): Promise<void> {
    // Service principals (e.g. sub "admin-bff") are not UUIDs: record them as
    // the nil UUID and keep the caller name in `resource`.
    const isUuid = UUID_RE.test(params.accessedBy);
    try {
      await this.prisma.piiAccessLog.create({
        data: {
          userId: params.userId,
          accessedBy: isUuid ? params.accessedBy : NIL_UUID,
          resource: isUuid
            ? params.resource
            : `${params.resource} via:${params.accessedBy}`.slice(0, 100),
          action: params.action,
          ipAddress: params.ip ? params.ip.slice(0, 45) : null,
        },
      });
    } catch (error) {
      this.logger.warn(`Failed to write PII access log: ${(error as Error).message}`);
    }
  }
}
