import {
  Injectable,
  Logger,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { BookingClient } from '../../clients/booking.client';
import { NotificationClient } from '../../clients/notification.client';
import { CreateReportDto, UpdateReportDto } from './dto/report.dto';

@Injectable()
export class ReportsService {
  private readonly logger = new Logger(ReportsService.name);
  private readonly violenceKeywords: string[];

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitmq: RabbitMQService,
    private readonly bookingClient: BookingClient,
    private readonly notificationClient: NotificationClient,
    private readonly config: ConfigService,
  ) {
    this.violenceKeywords = this.config
      .get<string>('VIOLENCE_KEYWORDS', '')
      .split(',')
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean);
  }

  async create(fromUserId: string, dto: CreateReportDto) {
    // Validate relationship: users shared a booking
    if (dto.bookingId) {
      const booking = await this.bookingClient.getBooking(dto.bookingId);
      if (!booking) {
        throw new BadRequestException('Booking not found');
      }
      const participants = [booking.passengerId, booking.driverId];
      if (
        !participants.includes(fromUserId) ||
        !participants.includes(dto.reportedUserId)
      ) {
        throw new BadRequestException(
          'Both users must be participants of the booking',
        );
      }
    } else {
      // Without bookingId, verify they shared some booking
      const shared = await this.bookingClient.usersSharedBooking(
        fromUserId,
        dto.reportedUserId,
      );
      if (!shared) {
        throw new BadRequestException(
          'No shared booking found between users',
        );
      }
    }

    const report = await this.prisma.report.create({
      data: {
        fromUserId,
        reportedUserId: dto.reportedUserId,
        bookingId: dto.bookingId,
        category: dto.category,
        description: dto.description,
        status: 'OPEN',
      },
    });

    // Check for high severity: violence keywords in description
    const isHighSeverity = this.containsViolenceKeywords(dto.description);

    if (isHighSeverity) {
      this.logger.warn(
        `High-severity report ${report.id}: violence keywords detected`,
      );
      await this.notificationClient.notifyAdminHighSeverityReport(
        report.id,
        dto.reportedUserId,
        dto.description,
      );
    }

    // Emit event
    await this.rabbitmq.publish('report.created', {
      reportId: report.id,
      fromUserId,
      reportedUserId: dto.reportedUserId,
      category: dto.category,
      isHighSeverity,
    });

    return report;
  }

  async update(reportId: string, dto: UpdateReportDto) {
    const report = await this.prisma.report.findUnique({
      where: { id: reportId },
    });
    if (!report) throw new NotFoundException('Report not found');

    const updated = await this.prisma.report.update({
      where: { id: reportId },
      data: {
        status: dto.status,
        resolution: dto.resolution,
        assignedTo: dto.assignedTo,
      },
    });

    if (dto.status === 'CLOSED') {
      await this.rabbitmq.publish('report.closed', {
        reportId,
        resolution: dto.resolution,
        reportedUserId: report.reportedUserId,
      });
    }

    return updated;
  }

  async getOpenReports(limit = 50) {
    return this.prisma.report.findMany({
      where: { status: { in: ['OPEN', 'REVIEWING'] } },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });
  }

  /** Paginated, filtered report list for staff (e.g. reports against one client). */
  async listReports(q: { reportedUserId?: string; status?: string[]; page?: number; limit?: number }) {
    const page = q.page ?? 1;
    const limit = q.limit ?? 20;
    const where = {
      ...(q.reportedUserId ? { reportedUserId: q.reportedUserId } : {}),
      ...(q.status?.length ? { status: { in: q.status } } : {}),
    };
    const [data, total] = await this.prisma.$transaction([
      this.prisma.report.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * limit, take: limit }),
      this.prisma.report.count({ where }),
    ]);
    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async getReport(id: string) {
    const report = await this.prisma.report.findUnique({ where: { id } });
    if (!report) throw new NotFoundException('Report not found');
    return report;
  }

  async getOpenReportsCount(): Promise<number> {
    return this.countByStatus(['OPEN', 'REVIEWING']);
  }

  /** Count reports in the given statuses (default: OPEN + REVIEWING). */
  async countByStatus(statuses?: string[]): Promise<number> {
    const list = statuses && statuses.length > 0 ? statuses : ['OPEN', 'REVIEWING'];
    return this.prisma.report.count({ where: { status: { in: list } } });
  }

  private containsViolenceKeywords(text: string): boolean {
    const lower = text.toLowerCase();
    return this.violenceKeywords.some((kw) => lower.includes(kw));
  }
}
