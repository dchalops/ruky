import { IsString, IsOptional, IsArray, ValidateNested, MinLength, MaxLength, ArrayMinSize, IsNumber, IsUUID, Min, IsInt, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

class CoordinateDto {
  @ApiProperty({ example: -0.2201 })
  @IsNumber()
  lat!: number;

  @ApiProperty({ example: -78.5123 })
  @IsNumber()
  lng!: number;
}

export class CreateRouteDto {
  @ApiProperty({ example: 'Centro-Norte Express' })
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ example: 'Ruta expresa del Centro Histórico al Parque La Carolina' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ example: 'Plaza Grande' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  originName?: string;

  @ApiPropertyOptional({ example: 'La Carolina' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  destinationName?: string;

  @ApiPropertyOptional({ example: 'cat-001' })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ example: 'CNE', description: 'Abreviatura de la ruta' })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  shortName?: string;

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

  @ApiPropertyOptional({ type: [CoordinateDto], minItems: 2 })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(2)
  @ValidateNested({ each: true })
  @Type(() => CoordinateDto)
  waypoints?: CoordinateDto[];
}
