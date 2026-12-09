import {
  IsUUID,
  IsInt,
  Min,
  Max,
  IsOptional,
  IsString,
  IsNumber,
  IsIn,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateRatingDto {
  @IsUUID()
  bookingId!: string;

  /** Optional: derived from the booking (passenger rates driver, driver rates passenger). */
  @IsOptional()
  @IsUUID()
  toUserId?: string;

  /** Optional: derived from the caller's side of the booking. */
  @IsOptional()
  @IsIn(['DRIVER', 'CLIENT'])
  roleRated?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  score!: number;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0)
  tipAmount?: number;
}

export class RatingResponse {
  id!: string;
  bookingId!: string;
  fromUserId!: string;
  toUserId!: string;
  roleRated!: string;
  score!: number;
  comment?: string | null;
  tipAmount!: number;
  createdAt!: string;
}
