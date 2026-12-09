import { IsString, IsOptional, Matches } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class TwoFactorVerifyDto {
  @ApiProperty({ example: '482916' })
  @IsString()
  @Matches(/^\d{6}$/, { message: 'El código TOTP debe ser de 6 dígitos' })
  totp!: string;

  @ApiPropertyOptional({ example: '2fa_tmp_k8j7h6g5f4d3s2a1' })
  @IsOptional()
  @IsString()
  tempToken?: string;
}
