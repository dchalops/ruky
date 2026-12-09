import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  IsIn,
  IsInt,
  Min,
  Max,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class GetNotificationsQuery {
  @IsOptional()
  @IsIn(['PUSH', 'SMS', 'EMAIL', 'IN_APP'])
  channel?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  unreadOnly?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;

  @IsOptional()
  @IsString()
  cursor?: string;
}

export class MarkReadParams {
  @IsUUID()
  id!: string;
}

export class NotificationResponse {
  id!: string;
  channel!: string;
  title!: string;
  body!: string;
  data?: Record<string, unknown> | null;
  readAt?: Date | null;
  sentAt?: Date | null;
  createdAt!: Date;
}

export class PaginatedNotificationsResponse {
  items!: NotificationResponse[];
  nextCursor?: string | null;
  total!: number;
}

export class InboxQuery {
  @IsOptional()
  @IsIn(['PUSH', 'SMS', 'EMAIL', 'IN_APP'])
  channel?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  unreadOnly?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 20;

  /** Id of the last item of the previous page (or an ISO date). */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  cursor?: string;
}

export class UpdatePreferenceDto {
  @IsIn(['TRANSACTIONAL', 'SECURITY', 'REMINDER', 'MARKETING'])
  category!: string;

  @IsIn(['PUSH', 'SMS', 'EMAIL'])
  channel!: string;

  @IsBoolean()
  enabled!: boolean;
}

export class UpdatePreferencesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => UpdatePreferenceDto)
  preferences!: UpdatePreferenceDto[];
}

/** Body of POST /internal/notifications/send (service-to-service). */
export class InternalSendNotificationDto {
  @IsUUID()
  userId!: string;

  @IsString()
  @MaxLength(100)
  templateKey!: string;

  @IsOptional()
  @IsObject()
  variables?: Record<string, string>;

  @IsOptional()
  @IsArray()
  @IsIn(['PUSH', 'SMS', 'EMAIL', 'IN_APP'], { each: true })
  channels?: string[];

  @IsOptional()
  @IsObject()
  data?: Record<string, string>;

  @IsOptional()
  @IsString()
  @MaxLength(90)
  idempotencyKey?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  email?: string;
}
