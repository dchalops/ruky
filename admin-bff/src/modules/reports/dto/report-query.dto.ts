import { IsOptional, IsString, IsIn, IsDateString } from 'class-validator';

export class RevenueQueryDto {
  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;

  @IsOptional()
  @IsIn(['day', 'week', 'month', 'route'])
  groupBy?: string;
}

export class ExportRequestDto {
  @IsIn(['revenue', 'bookings', 'ratings'])
  reportType!: string;

  @IsDateString()
  from!: string;

  @IsDateString()
  to!: string;

  @IsOptional()
  @IsIn(['csv', 'xlsx'])
  format?: string = 'xlsx';

  @IsOptional()
  @IsString()
  groupBy?: string;
}
