import { Injectable } from '@nestjs/common';
import { PaymentMethodToken } from '@prisma/client';
import { notFound } from '../../common/errors';
import { PaymentMethodsRepository } from './payment-methods.repository';
import { CreatePaymentMethodDto } from './dto/payment-method.dto';

/**
 * Tokenised payment methods (spec /users/me/payment-methods). Only the opaque
 * gateway token is stored — never the PAN — and it is never returned.
 * NOTE: the passenger app currently manages cards through payment-service
 * (/api/v1/payments/methods); this store backs the user-service contract.
 */
@Injectable()
export class PaymentMethodsService {
  constructor(private readonly repo: PaymentMethodsRepository) {}

  static toDto(m: PaymentMethodToken) {
    return {
      id: m.id,
      type: 'card',
      gateway: m.gateway,
      last4: m.last4 ?? '',
      brand: m.brand ?? 'unknown',
      expiryMonth: m.expMonth,
      expiryYear: m.expYear,
      isDefault: m.isDefault,
      createdAt: m.createdAt.toISOString(),
    };
  }

  async list(userId: string) {
    const rows = await this.repo.listActive(userId);
    return { data: rows.map(PaymentMethodsService.toDto) };
  }

  async create(userId: string, dto: CreatePaymentMethodDto) {
    const row = await this.repo.create(userId, {
      gateway: dto.gateway,
      token: dto.token,
      last4: dto.last4 ?? null,
      brand: dto.brand ?? null,
      expMonth: dto.expiryMonth ?? null,
      expYear: dto.expiryYear ?? null,
      isDefault: !!dto.isDefault,
    });
    return PaymentMethodsService.toDto(row);
  }

  async setDefault(userId: string, id: string) {
    const method = await this.repo.findActiveOwned(userId, id);
    if (!method) throw notFound('PAYMENT_METHOD_NOT_FOUND', 'Método de pago no encontrado');
    return PaymentMethodsService.toDto(await this.repo.setDefault(userId, id));
  }

  async remove(userId: string, id: string): Promise<void> {
    const method = await this.repo.findActiveOwned(userId, id);
    if (!method) throw notFound('PAYMENT_METHOD_NOT_FOUND', 'Método de pago no encontrado');
    await this.repo.softDelete(method);
  }
}
