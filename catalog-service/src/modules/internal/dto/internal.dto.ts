import { IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const YYYY_MM_DD = /^\d{4}-\d{2}-\d{2}$/;

/** `a,b,c` (or repeated params) → string[] */
const toList = ({ value }: { value: unknown }): string[] | undefined => {
  if (value === undefined || value === null || value === '') return undefined;
  const raw = Array.isArray(value) ? value : String(value).split(',');
  return raw.map((v) => String(v).trim()).filter((v) => v.length > 0);
};

export class DateQueryDto {
  @ApiProperty({ example: '2026-11-18', description: 'Fecha de servicio (YYYY-MM-DD, hora de Quito)' })
  @IsString()
  @Matches(YYYY_MM_DD, { message: 'Formato YYYY-MM-DD requerido' })
  date!: string;
}

export class HolidayCheckQueryDto extends DateQueryDto {
  @ApiPropertyOptional({ example: 'EC', default: 'EC' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z]{2}$/, { message: 'country debe ser un código ISO-3166 alpha-2' })
  country?: string;
}

export class PrivatePricingRuleQueryDto extends DateQueryDto {
  @ApiProperty()
  @IsUUID()
  categoryId!: string;

  @ApiPropertyOptional({ description: 'Zona operativa de origen (reservado; las reglas aún no son por zona)' })
  @IsOptional()
  @IsUUID()
  zoneId?: string;
}

export class SurgeZonesQueryDto {
  @ApiPropertyOptional({ example: '2026-11-18T08:15:00-05:00', description: 'Instante a evaluar (default: ahora)' })
  @IsOptional()
  @IsString()
  at?: string;
}

export class AvailableVehicleQueryDto extends DateQueryDto {
  @ApiProperty()
  @IsUUID()
  routeId!: string;

  @ApiProperty()
  @IsUUID()
  scheduleId!: string;

  @ApiPropertyOptional({ example: 1, description: 'Asientos mínimos requeridos' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(60)
  seats?: number;

  @ApiPropertyOptional({ description: 'IDs de vehículo a excluir (separados por coma)' })
  @IsOptional()
  @Transform(toList)
  @IsUUID('all', { each: true })
  excludeVehicleIds?: string[];

  @ApiPropertyOptional({ description: 'IDs de conductor a excluir (separados por coma)' })
  @IsOptional()
  @Transform(toList)
  @IsUUID('all', { each: true })
  excludeDriverIds?: string[];
}
