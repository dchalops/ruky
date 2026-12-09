import { IsString, IsNumber, IsOptional, MaxLength, Min, Max } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateStopDto {
  @ApiProperty({ example: 'Estación El Ejido' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: 3 })
  @IsNumber()
  @Min(1)
  sequence!: number;

  @ApiProperty({ example: -0.2150 })
  @IsNumber()
  @Min(-90)
  @Max(90)
  lat!: number;

  @ApiProperty({ example: -78.5000 })
  @IsNumber()
  @Min(-180)
  @Max(180)
  lng!: number;

  @ApiPropertyOptional({ example: 'Av. 6 de Diciembre y Patria' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;
}
