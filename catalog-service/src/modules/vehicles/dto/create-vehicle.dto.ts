import { IsString, IsInt, IsIn, IsOptional, IsUUID, MaxLength, Min, Max, Matches } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateVehicleDto {
  @ApiProperty({ example: 'PBA-1234' })
  @IsString()
  @Matches(/^[A-Z]{3}-\d{3,4}$/, { message: 'Formato de placa ecuatoriana requerido (ABC-1234)' })
  plate!: string;

  @ApiProperty({ example: 'Toyota' })
  @IsString()
  @MaxLength(50)
  brand!: string;

  @ApiProperty({ example: 'HiAce' })
  @IsString()
  @MaxLength(50)
  model!: string;

  @ApiProperty({ example: 2023 })
  @IsInt()
  @Min(2000)
  @Max(2030)
  year!: number;

  @ApiProperty({ example: 'Blanco' })
  @IsString()
  @MaxLength(30)
  color!: string;

  /** Pasajeros sin contar al chofer: 4 = auto de 5 asientos, 6 = van de 7 asientos. */
  @ApiPropertyOptional({ example: 4, enum: [4, 6], description: 'Pasajeros (sin chofer): 4 → 5 asientos, 6 → 7 asientos' })
  @IsOptional()
  @IsInt()
  @IsIn([4, 6], { message: 'capacity debe ser 4 (auto de 5 asientos) o 6 (van de 7 asientos)' })
  capacity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  driverId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  photoUrl?: string;

  @ApiPropertyOptional({ example: '2027-01-15' })
  @IsOptional()
  @IsString()
  soatExpiresAt?: string;

  @ApiPropertyOptional({ example: '2027-06-30' })
  @IsOptional()
  @IsString()
  rtmExpiresAt?: string;
}
