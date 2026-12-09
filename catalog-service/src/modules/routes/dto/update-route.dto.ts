import { IsString, IsOptional, IsBoolean, IsNumber, MaxLength, IsUUID, Min, IsInt, Max } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateRouteDto {
  @ApiPropertyOptional({ example: 'Centro-Norte Express V2' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ example: 'CNE', description: 'Abreviatura de la ruta' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  shortName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ example: 0.35, description: 'Tarifa referencial por asiento (USD)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  pricePerSeat?: number;

  @ApiPropertyOptional({ example: 2, description: 'Mínimo de pasajeros para que el viaje salga (se revisa 3 h antes). Vacío = valor general' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(6)
  minPassengers?: number | null;

  @ApiPropertyOptional({ example: 'Plaza Grande' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  originName?: string;

  @ApiPropertyOptional({ example: 'La Carolina' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  destinationName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ example: 6.4 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  distanceKm?: number;

  @ApiPropertyOptional({ example: 25 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  estimatedDurationMin?: number;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
