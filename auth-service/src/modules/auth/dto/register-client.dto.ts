import { IsString, IsOptional, IsEmail, Matches, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RegisterClientDto {
  @ApiProperty({ example: '+593991234567', description: 'Teléfono E.164 Ecuador' })
  @IsString()
  @Matches(/^\+593\d{9}$/, { message: 'Formato E.164 requerido (+593XXXXXXXXX)' })
  phone!: string;

  @ApiPropertyOptional({ example: 'maria.garcia@example.com' })
  @IsOptional()
  @IsEmail({}, { message: 'Email inválido' })
  email?: string;

  @ApiProperty({ example: 'María' })
  @IsString()
  @MaxLength(100)
  firstName!: string;

  @ApiProperty({ example: 'García' })
  @IsString()
  @MaxLength(100)
  lastName!: string;
}
