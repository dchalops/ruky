import { IsString, IsArray, ValidateNested, ArrayMinSize, IsNumber } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

class CoordinateDto {
  @ApiProperty({ example: -0.2201 })
  @IsNumber()
  lat!: number;

  @ApiProperty({ example: -78.5123 })
  @IsNumber()
  lng!: number;
}

export class UpdatePolylineDto {
  @ApiProperty({ example: '~d|cA~pfsM...' })
  @IsString()
  polylineEncoded!: string;

  @ApiProperty({ type: [CoordinateDto], minItems: 2 })
  @IsArray()
  @ArrayMinSize(2)
  @ValidateNested({ each: true })
  @Type(() => CoordinateDto)
  waypoints!: CoordinateDto[];
}
