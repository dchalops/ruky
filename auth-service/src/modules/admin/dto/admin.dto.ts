import {
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  MinLength,
  Max,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';

export class ListUsersQueryDto {
  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ enum: ['CLIENT', 'DRIVER', 'ADMIN', 'SUPER_ADMIN', 'SUPPORT'] })
  @IsOptional()
  @IsString()
  role?: string;

  @ApiPropertyOptional({ enum: ['ACTIVE', 'SUSPENDED', 'PENDING_VERIFICATION', 'DELETED'] })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ description: 'Buscar por nombre, email o telefono' })
  @IsOptional()
  @IsString()
  search?: string;
}

export class UpdateStatusDto {
  @ApiProperty({ enum: ['ACTIVE', 'SUSPENDED'] })
  @IsEnum(['ACTIVE', 'SUSPENDED'], { message: 'Status debe ser ACTIVE o SUSPENDED' })
  status!: 'ACTIVE' | 'SUSPENDED';
}

export class CreateAdminDto {
  @ApiProperty()
  @IsEmail({}, { message: 'Email invalido' })
  email!: string;

  @ApiProperty()
  @IsString()
  @MinLength(8, { message: 'La contrasena debe tener al menos 8 caracteres' })
  password!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  firstName!: string;

  @ApiProperty()
  @IsString()
  @MaxLength(100)
  lastName!: string;

  @ApiProperty({ enum: ['ADMIN', 'SUPPORT'] })
  @IsEnum(['ADMIN', 'SUPPORT'], { message: 'Role debe ser ADMIN o SUPPORT' })
  role!: 'ADMIN' | 'SUPPORT';
}

export class UpdateRoleDto {
  @ApiProperty({ enum: ['ADMIN', 'SUPPORT'] })
  @IsEnum(['ADMIN', 'SUPPORT'], { message: 'Role debe ser ADMIN o SUPPORT' })
  role!: 'ADMIN' | 'SUPPORT';
}
