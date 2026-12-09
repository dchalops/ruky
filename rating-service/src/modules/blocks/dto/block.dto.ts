import { IsUUID, IsOptional, IsString } from 'class-validator';

export class CreateBlockDto {
  @IsUUID()
  blockerId!: string;

  @IsUUID()
  blockedId!: string;

  @IsOptional()
  @IsString()
  reason?: string;
}
