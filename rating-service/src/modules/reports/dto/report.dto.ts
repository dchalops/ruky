import {
  IsArray,
  IsUUID,
  IsOptional,
  IsString,
  IsIn,
  IsInt,
  Max,
  Min,
  MinLength,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

export class CreateReportDto {
  @IsUUID()
  reportedUserId!: string;

  @IsOptional()
  @IsUUID()
  bookingId?: string;

  @IsIn(['INAPPROPRIATE_BEHAVIOR', 'SAFETY', 'FRAUD', 'OTHER'])
  category!: string;

  @IsString()
  @MinLength(10)
  description!: string;
}

export class UpdateReportDto {
  @IsOptional()
  @IsIn(['OPEN', 'REVIEWING', 'CLOSED'])
  status?: string;

  @IsOptional()
  @IsString()
  resolution?: string;

  @IsOptional()
  @IsUUID()
  assignedTo?: string;
}

export class ReportResponse {
  id!: string;
  fromUserId!: string;
  reportedUserId!: string;
  bookingId?: string | null;
  category!: string;
  description!: string;
  status!: string;
  resolution?: string | null;
  assignedTo?: string | null;
  createdAt!: Date;
  updatedAt!: Date;
}

export const REPORT_STATUSES = ['OPEN', 'REVIEWING', 'CLOSED'] as const;

/** `GET /admin/reports/count?status=OPEN` or `?status=OPEN,REVIEWING`. */
export class CountReportsQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === undefined || value === null || value === ''
      ? undefined
      : String(value)
          .split(',')
          .map((v) => v.trim().toUpperCase())
          .filter((v) => v.length > 0),
  )
  @IsArray()
  @IsIn(REPORT_STATUSES, { each: true })
  status?: string[];
}

/**
 * `GET /admin/reports` filters. Without any filter the endpoint keeps its
 * legacy behaviour (array of OPEN + REVIEWING reports); with filters it
 * returns `{data,total,page,limit,totalPages}`.
 */
export class ListReportsQueryDto {
  @IsOptional()
  @IsUUID()
  reportedUserId?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === undefined || value === null || value === ''
      ? undefined
      : String(value)
          .split(',')
          .map((v) => v.trim().toUpperCase())
          .filter((v) => v.length > 0),
  )
  @IsArray()
  @IsIn(REPORT_STATUSES, { each: true })
  status?: string[];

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
}
