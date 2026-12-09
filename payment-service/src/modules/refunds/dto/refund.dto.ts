import {
  IsUUID,
  IsNumber,
  IsOptional,
  IsString,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateRefundDto {
  @IsUUID()
  transactionId!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.01)
  amount!: number;

  @IsOptional()
  @IsString()
  reason?: string;

  @IsOptional()
  @IsString()
  idempotencyKey?: string;
}

export class RefundResponse {
  id!: string;
  transactionId!: string;
  amount!: string;
  reason?: string | null;
  status!: string;
  gatewayRefundRef?: string | null;
  createdAt!: Date;
}
