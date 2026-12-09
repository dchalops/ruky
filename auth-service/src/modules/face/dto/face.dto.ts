import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Max base64 length of one frame (~3 MB of JPEG). */
export const FACE_IMAGE_MAX_BASE64 = 4_000_000;

export class FaceChallengeDto {
  @ApiProperty({ example: '+593991234567' })
  @IsString()
  @Matches(/^\+593\d{9}$/, { message: 'Formato E.164 requerido (+593XXXXXXXXX)' })
  phone!: string;
}

export class FaceVerifyDto {
  @ApiProperty({ example: '+593991234567' })
  @IsString()
  @Matches(/^\+593\d{9}$/, { message: 'Formato E.164 requerido (+593XXXXXXXXX)' })
  phone!: string;

  @ApiProperty({ description: 'challenge_id devuelto por POST /auth/face/challenge (un solo uso).' })
  @IsUUID()
  challengeId!: string;

  @ApiProperty({ description: 'Foto JPEG mirando al frente (base64 o data URL).' })
  @IsString()
  @MinLength(100)
  @MaxLength(FACE_IMAGE_MAX_BASE64)
  frontImage!: string;

  @ApiProperty({ description: 'Foto JPEG con la cabeza girada hacia un lado (base64 o data URL).' })
  @IsString()
  @MinLength(100)
  @MaxLength(FACE_IMAGE_MAX_BASE64)
  turnImage!: string;

  @ApiPropertyOptional({
    description:
      'true = registrarse en la app indicada por `app`: crea la cuenta si el teléfono no existe y, en la ' +
      'app del conductor, convierte una cuenta de pasajero en conductor (KYC pendiente).',
  })
  @IsOptional()
  @IsBoolean()
  register?: boolean;

  @ApiPropertyOptional({
    enum: ['PASSENGER', 'DRIVER'],
    description:
      'App que inicia sesión: la sesión tiene rol CLIENT (pasajero) o DRIVER (conductor). Una misma cuenta ' +
      'puede ser pasajero y conductor. Sin este campo: register → PASSENGER; si no, el rol de la cuenta.',
  })
  @IsOptional()
  @IsIn(['PASSENGER', 'DRIVER'])
  app?: 'PASSENGER' | 'DRIVER';
}
