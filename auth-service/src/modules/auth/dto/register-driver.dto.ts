import { IsString, IsOptional, IsEmail, Matches, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RegisterDriverDto {
  @ApiProperty({ example: '+593992345678' })
  @IsString()
  @Matches(/^\+593\d{9}$/, { message: 'Formato E.164 requerido (+593XXXXXXXXX)' })
  phone!: string;

  @ApiPropertyOptional({ example: 'juan.perez@example.com' })
  @IsOptional()
  @IsEmail({}, { message: 'Email inválido' })
  email?: string;

  @ApiProperty({ example: 'Juan' })
  @IsString()
  @MaxLength(100)
  firstName!: string;

  @ApiProperty({ example: 'Pérez' })
  @IsString()
  @MaxLength(100)
  lastName!: string;

  @ApiProperty({ example: 'EC-1710-009876' })
  @IsString()
  @MaxLength(30)
  licenseNumber!: string;
}
