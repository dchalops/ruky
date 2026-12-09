import { IsString, IsNumber, IsUUID, IsOptional, Min } from 'class-validator';

export class PreAuthorizeDto {
  @IsUUID()
  userId: string;

  @IsNumber()
  @Min(0.01)
  amount: number;

  @IsString()
  currency: string = 'USD';

  @IsUUID()
  @IsOptional()
  dispatchRequestId?: string;

  @IsString()
  idempotencyKey: string;

  @IsString()
  @IsOptional()
  description?: string;
}

export class CaptureDto {
  @IsNumber()
  @Min(0.01)
  amount: number;
}
