import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

export const TICKET_STATUSES = ['OPEN', 'IN_REVIEW', 'CLOSED'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
export type TicketPriority = (typeof TICKET_PRIORITIES)[number];

export const TICKET_CATEGORIES = [
  'BOOKING',
  'PAYMENT',
  'DRIVER',
  'ACCOUNT',
  'APP',
  'SAFETY',
  'OTHER',
] as const;

export const STAFF_ROLES = ['ADMIN', 'SUPER_ADMIN', 'SUPPORT'] as const;

/** Accepts `status=OPEN` or `status=OPEN,IN_REVIEW` and normalises to an upper-case array. */
const toUpperList = ({ value }: { value: unknown }) => {
  if (value === undefined || value === null || value === '') return undefined;
  const raw = Array.isArray(value) ? value : String(value).split(',');
  return raw
    .map((v) => String(v).trim().toUpperCase())
    .filter((v) => v.length > 0);
};

const trimString = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// ─── User-facing ────────────────────────────────────────────────

export class CreateSupportTicketDto {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  subject!: string;

  /** First message of the conversation (optional, may be empty). */
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(5000)
  body?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsIn(TICKET_CATEGORIES)
  category?: string;

  @IsOptional()
  @IsUUID()
  bookingId?: string;
}

export class AddSupportMessageDto {
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  content!: string;
}

export class ListMyTicketsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @Transform(toUpperList)
  @IsIn(TICKET_STATUSES, { each: true })
  status?: string[];
}

// ─── Staff-facing ───────────────────────────────────────────────

export class ListTicketsQueryDto extends ListMyTicketsQueryDto {
  @IsOptional()
  @Transform(toUpperList)
  @IsIn(TICKET_PRIORITIES, { each: true })
  priority?: string[];

  /** A staff user id, `me` or `unassigned`. */
  @IsOptional()
  @IsString()
  @MaxLength(36)
  assignedTo?: string;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  search?: string;

  /** createdAt | updatedAt | lastMessageAt | status | priority | subject | userName (others fall back to createdAt). */
  @IsOptional()
  @IsString()
  @MaxLength(30)
  sortField?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.toLowerCase() : value,
  )
  @IsIn(['asc', 'desc'])
  sortDir?: 'asc' | 'desc';
}

export class UpdateSupportTicketDto {
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @IsIn(TICKET_STATUSES)
  status?: TicketStatus;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.toUpperCase() : value,
  )
  @IsIn(TICKET_PRIORITIES)
  priority?: TicketPriority;

  /** Staff user id; `null` unassigns the ticket. */
  @IsOptional()
  @IsUUID()
  assignedTo?: string | null;
}

// ─── Response shapes ────────────────────────────────────────────

export interface TicketMessageResponse {
  id: string;
  ticketId: string;
  senderId: string;
  senderName: string;
  senderRole: 'USER' | 'ADMIN';
  content: string;
  createdAt: string;
}

export interface TicketResponse {
  id: string;
  userId: string;
  userName: string;
  userRole: string;
  subject: string;
  category: string | null;
  bookingId: string | null;
  status: TicketStatus;
  priority: TicketPriority;
  assignedTo: string | null;
  messageCount?: number;
  lastMessageAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  messages?: TicketMessageResponse[];
}

export interface PaginatedTickets {
  data: TicketResponse[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
