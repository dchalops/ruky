import { IsString, IsEnum, IsInt, IsOptional, IsArray, ValidateNested, Matches, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DayOfWeek } from '@prisma/client';

export class CreateScheduleDto {
  @ApiProperty({ enum: DayOfWeek, example: 'MONDAY' })
  @IsEnum(DayOfWeek)
  dayOfWeek!: DayOfWeek;

  @ApiProperty({ example: '07:30' })
  @IsString()
  @Matches(/^\d{2}:\d{2}$/, { message: 'Formato HH:mm requerido' })
  departureTime!: string;

  @ApiPropertyOptional({ example: '08:00' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{2}:\d{2}$/, { message: 'Formato HH:mm requerido' })
  arrivalTime?: string;

  @ApiPropertyOptional({ example: 4 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  capacity?: number;

  @ApiPropertyOptional({ example: 'vehicle-uuid' })
  @IsOptional()
  @IsString()
  vehicleId?: string;

  @ApiPropertyOptional({ example: 'driver-uuid' })
  @IsOptional()
  @IsString()
  driverId?: string;
}

class ScheduleExceptionDto {
  @ApiProperty({ example: '2026-05-07' })
  @IsString()
  date!: string;

  @ApiPropertyOptional({ example: 'Feriado' })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class BulkCreateScheduleDto {
  @ApiProperty({ type: [CreateScheduleDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateScheduleDto)
  schedules!: CreateScheduleDto[];
}

export class CreateScheduleExceptionDto {
  @ApiProperty({ example: '2026-05-07' })
  @IsString()
  date!: string;

  @ApiPropertyOptional({ example: 'Feriado nacional' })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class ListRouteSchedulesQueryDto {
  @ApiPropertyOptional({
    example: '2026-05-07',
    description: 'Fecha de viaje (YYYY-MM-DD). Si se envía, solo horarios que operan ese día',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Formato YYYY-MM-DD requerido' })
  date?: string;
}
