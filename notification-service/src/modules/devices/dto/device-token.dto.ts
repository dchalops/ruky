import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

const upper = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.toUpperCase() : value;

export class RegisterDeviceTokenDto {
  @IsString()
  @MinLength(10)
  @MaxLength(512)
  token!: string;

  @IsOptional()
  @Transform(upper)
  @IsIn(['ANDROID', 'IOS', 'WEB'])
  platform?: string;

  /** Defaults from the JWT role: DRIVER → DRIVER, otherwise PASSENGER. */
  @IsOptional()
  @Transform(upper)
  @IsIn(['PASSENGER', 'DRIVER'])
  app?: 'PASSENGER' | 'DRIVER';
}

export class InternalRegisterDeviceTokenDto extends RegisterDeviceTokenDto {
  @IsUUID()
  userId!: string;
}

export class InternalUnregisterDeviceTokenDto {
  @IsString()
  @MinLength(10)
  @MaxLength(512)
  token!: string;

  @IsOptional()
  @IsUUID()
  userId?: string;
}
