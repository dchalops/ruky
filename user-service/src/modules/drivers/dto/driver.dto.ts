import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DriverOnlineStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

export class ListDriversQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'Nombre, apellido, email, teléfono o licencia' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'SUSPENDED', 'INACTIVE'], description: 'Estado de cuenta' })
  @IsOptional()
  @IsIn(['ACTIVE', 'SUSPENDED', 'INACTIVE'])
  status?: 'ACTIVE' | 'SUSPENDED' | 'INACTIVE';

  @ApiPropertyOptional({ enum: ['PENDING', 'APPROVED', 'REJECTED'] })
  @IsOptional()
  @IsIn(['PENDING', 'APPROVED', 'REJECTED'])
  kycStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional({ enum: DriverOnlineStatus })
  @IsOptional()
  @IsEnum(DriverOnlineStatus)
  onlineStatus?: DriverOnlineStatus;

  @ApiPropertyOptional({ enum: ['firstName', 'lastName', 'rating', 'totalTrips', 'createdAt'] })
  @IsOptional()
  @IsIn(['firstName', 'lastName', 'rating', 'totalTrips', 'createdAt'])
  sortField?: 'firstName' | 'lastName' | 'rating' | 'totalTrips' | 'createdAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDir?: 'asc' | 'desc';
}

export class DriverCountQueryDto {
  @ApiPropertyOptional({ enum: DriverOnlineStatus, default: 'ONLINE' })
  @IsOptional()
  @IsEnum(DriverOnlineStatus)
  status?: DriverOnlineStatus;
}

export class UpdateDriverStatusDto {
  @ApiProperty({ enum: DriverOnlineStatus, example: 'ON_TRIP' })
  @IsEnum(DriverOnlineStatus)
  onlineStatus!: DriverOnlineStatus;
}

export class ReviewDocumentDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional({ description: 'Obligatorio al rechazar', example: 'Foto borrosa' })
  @ValidateIf((o: ReviewDocumentDto) => o.status === 'REJECTED' || o.reason !== undefined)
  @IsString()
  @Matches(/\S/, { message: 'reason es obligatorio al rechazar' })
  @MaxLength(500)
  reason?: string;

  @ApiPropertyOptional({ description: 'Fecha de vencimiento del documento (YYYY-MM-DD)' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'expiryDate debe tener formato YYYY-MM-DD' })
  expiryDate?: string;
}

export class ReviewKycDto {
  @ApiProperty({ enum: ['APPROVED', 'REJECTED'] })
  @IsIn(['APPROVED', 'REJECTED'])
  status!: 'APPROVED' | 'REJECTED';

  @ApiPropertyOptional({ example: 'Documentación completa y verificada' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
