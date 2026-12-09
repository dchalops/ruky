import { IsString, IsEnum, IsOptional, Matches } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OtpPurpose } from '@prisma/client';

export class OtpVerifyDto {
  @ApiProperty({ example: '+593991234567' })
  @IsString()
  @Matches(/^\+593\d{9}$/, { message: 'Formato E.164 requerido (+593XXXXXXXXX)' })
  phone!: string;

  @ApiProperty({ example: '483921' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'El código debe ser de 6 dígitos' })
  code!: string;

  @ApiPropertyOptional({
    enum: OtpPurpose,
    example: 'LOGIN',
    description:
      'Opcional. Si se omite se deduce: cuenta activa → LOGIN, cuenta pendiente de verificación → REGISTRATION.',
  })
  @IsOptional()
  @IsEnum(OtpPurpose)
  purpose?: OtpPurpose;
}
