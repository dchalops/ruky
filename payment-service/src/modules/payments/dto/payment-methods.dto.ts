import { IsNumberString, IsString, IsUUID, Matches, MaxLength } from 'class-validator';

export class PaymentMethodIdParam {
  /** Internal payment-method UUID (older clients: gateway id, Stripe pm_...). */
  @IsString()
  @MaxLength(100)
  @Matches(/^[A-Za-z0-9_-]+$/)
  id!: string;
}

export class PaymentIdParam {
  @IsUUID()
  paymentId!: string;
}

export class InvoiceDocumentQuery {
  @IsNumberString()
  exp!: string;

  @IsString()
  @Matches(/^[0-9a-f]{64}$/)
  sig!: string;
}
