import {
  IsNotEmpty,
  IsUUID,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  IsIn,
} from 'class-validator';
import { Type } from 'class-transformer';

export class ChargeDto {
  /** Shared-route booking; omitted for private rides (dispatch). */
  @IsOptional()
  @IsUUID()
  bookingId?: string;

  @IsUUID()
  userId!: string;

  @IsUUID()
  @IsOptional()
  driverId?: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.01)
  amount!: number;

  @IsString()
  @IsIn(['USD'])
  currency: string = 'USD';

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  paymentMethodId?: string;

  @IsOptional()
  @IsString()
  idempotencyKey?: string;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsUUID()
  routeId?: string;
}

export class TransactionResponse {
  id!: string;
  bookingId?: string | null;
  userId!: string;
  driverId?: string | null;
  type!: string;
  amount!: string;
  currency!: string;
  gateway!: string;
  gatewayRef?: string | null;
  status!: string;
  createdAt!: Date;
}
