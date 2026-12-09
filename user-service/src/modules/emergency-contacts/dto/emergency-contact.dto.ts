import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateEmergencyContactDto {
  @ApiProperty({ example: 'Ana Pérez' })
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  name!: string;

  @ApiProperty({ example: '+593991234567' })
  @IsString()
  @MinLength(7)
  @MaxLength(25)
  phone!: string;

  @ApiPropertyOptional({ example: 'Madre' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  relationship?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;
}

/** PATCH: any subset of the fields. */
export class UpdateEmergencyContactDto extends PartialType(CreateEmergencyContactDto) {}
