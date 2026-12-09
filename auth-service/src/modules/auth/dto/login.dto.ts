import { IsString, IsOptional, IsEmail, Matches, MinLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class LoginDto {
  @ApiPropertyOptional({ example: '+593991234567', description: 'Login OTP (client/driver)' })
  @IsOptional()
  @IsString()
  @Matches(/^\+593\d{9}$/, { message: 'Formato E.164 requerido (+593XXXXXXXXX)' })
  phone?: string;

  @ApiPropertyOptional({ example: '483921', description: 'Código OTP de 6 dígitos' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{6}$/, { message: 'El código debe ser de 6 dígitos' })
  code?: string;

  @ApiPropertyOptional({ example: 'admin@ruky.com', description: 'Login con contraseña (admin)' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: 'S3cur3P@ssw0rd!' })
  @IsOptional()
  @IsString()
  @MinLength(8)
  password?: string;
}
