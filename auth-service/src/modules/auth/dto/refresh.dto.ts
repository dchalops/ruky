import { IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class RefreshDto {
  @ApiProperty({ example: 'rt_a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4' })
  @IsString()
  refreshToken!: string;
}
