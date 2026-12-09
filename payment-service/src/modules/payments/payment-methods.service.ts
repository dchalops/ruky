import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentMethod, Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  IPaymentGateway,
  PAYMENT_GATEWAY,
  SavedPaymentMethod,
} from '../../infrastructure/gateways/payment-gateway.interface';
import { withGatewayErrors } from '../../infrastructure/gateways/gateway-errors';
import {
  CASH_PAYMENT_METHOD_ID,
  GATEWAY_PM_RE,
  TRANSFER_PAYMENT_METHOD_ID,
  UUID_RE,
  WALLET_PAYMENT_METHOD_ID,
  isCashMethod,
  isTransferMethod,
  isWalletMethod,
} from './payment-method.constants';
import { WalletService } from './wallet.service';
import { BankTransferSettingsService } from './bank-transfer-settings.service';

export interface PaymentMethodView {
  /** Stable internal UUID (CASH: the well-known CASH_PAYMENT_METHOD_ID). */
  id: string;
  type: 'CARD' | 'CASH' | 'TRANSFER' | 'WALLET';
  brand: string;
  last4: string | null;
  expiryMonth: number | null;
  expiryYear: number | null;
  isDefault: boolean;
  /** TRANSFER only: bank account to transfer to (panel parameter). */
  instructions?: string | null;
  /** TRANSFER / WALLET: valid for shared-route bookings, not private rides. */
  bookingsOnly?: boolean;
  /** CASH: private rides only (shared routes are paid before reserving). */
  privateRidesOnly?: boolean;
  /** WALLET only: available balance (it must cover the whole fare). */
  balance?: number;
}

/** What a booking / ride payment-method id resolves to. */
export type ResolvedPaymentMethod =
  | { kind: 'CASH'; id: string }
  | { kind: 'TRANSFER'; id: string }
  | { kind: 'WALLET'; id: string }
  | {
      kind: 'CARD';
      id: string;
      gatewayPaymentMethodId: string;
      gatewayCustomerId: string;
    };

/**
 * Passenger payment methods.
 *
 * Cards live in the gateway (Stripe customer per user in payment_customers);
 * each card gets a stable internal UUID in payment_methods, which is what the
 * apps send to booking-service / dispatch-service. Cash is always available
 * under the well-known CASH_PAYMENT_METHOD_ID.
 */
@Injectable()
export class PaymentMethodsService {
  private readonly logger = new Logger(PaymentMethodsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: IPaymentGateway,
    private readonly bankTransfer: BankTransferSettingsService,
    private readonly wallet?: WalletService,
  ) {}

  /**
   * Saved cards (synced from the gateway) followed by CASH. When the gateway
   * is unavailable the last known cards are returned, so cash bookings never
   * depend on Stripe. CASH is the default when there is no default card.
   */
  async list(userId: string): Promise<PaymentMethodView[]> {
    const customer = await this.prisma.paymentCustomer.findUnique({ where: { userId } });
    // No customer yet → no cards; no gateway call needed (works without Stripe).
    if (!customer) return [cashView(true), await this.transferView(), ...(await this.walletView(userId))];

    let rows: PaymentMethod[];
    let defaultPm = customer.defaultPaymentMethodId;
    try {
      const methods = await this.gateway.listPaymentMethods(customer.gatewayCustomerId);
      rows = await this.sync(userId, customer.gatewayCustomerId, methods);

      const stillAttached = methods.some((m) => m.id === defaultPm);
      if (methods.length > 0 && !stillAttached) {
        // First card (or default removed elsewhere) → newest card becomes default.
        defaultPm = methods[0].id;
        await this.saveDefault(userId, customer.gatewayCustomerId, defaultPm);
      } else if (methods.length === 0 && defaultPm) {
        defaultPm = null;
        await this.prisma.paymentCustomer.update({
          where: { userId },
          data: { defaultPaymentMethodId: null },
        });
      }
    } catch (error) {
      this.logger.warn(
        `Gateway unavailable listing cards of ${userId}, serving cached cards: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      rows = await this.prisma.paymentMethod.findMany({
        where: { userId, detachedAt: null },
        orderBy: { createdAt: 'desc' },
      });
    }

    const cards = rows.map((r) => cardView(r, r.gatewayPaymentMethodId === defaultPm));
    const hasDefaultCard = cards.some((c) => c.isDefault);
    return [
      ...cards,
      cashView(!hasDefaultCard),
      await this.transferView(),
      ...(await this.walletView(userId)),
    ];
  }

  /** "Saldo a favor": listed only with a positive balance. */
  private async walletView(userId: string): Promise<PaymentMethodView[]> {
    const balance = this.wallet ? await this.wallet.balance(userId) : 0;
    if (!(balance > 0)) return [];
    return [
      {
        id: WALLET_PAYMENT_METHOD_ID,
        type: 'WALLET',
        brand: 'wallet',
        last4: null,
        expiryMonth: null,
        expiryYear: null,
        isDefault: false,
        bookingsOnly: true,
        balance,
      },
    ];
  }

  /** Bank transfer (never the default; bookings only). */
  private async transferView(): Promise<PaymentMethodView> {
    return {
      id: TRANSFER_PAYMENT_METHOD_ID,
      type: 'TRANSFER',
      brand: 'transfer',
      last4: null,
      expiryMonth: null,
      expiryYear: null,
      isDefault: false,
      instructions: await this.bankTransfer.accountDetails(),
      bookingsOnly: true,
    };
  }

  /** Creates a hosted Stripe Checkout (mode=setup, i.e. a SetupIntent) to add a card. */
  async createSetup(userId: string) {
    const customerId = await this.ensureCustomer(userId);
    const session = await withGatewayErrors(() =>
      this.gateway.createSetupSession({
        customerId,
        userId,
        successUrl:
          this.config.get<string>('PAYMENT_SETUP_SUCCESS_URL') ||
          'https://ruky.ec/pagos/tarjeta-agregada?session_id={CHECKOUT_SESSION_ID}',
        cancelUrl:
          this.config.get<string>('PAYMENT_SETUP_CANCEL_URL') ||
          'https://ruky.ec/pagos/tarjeta-cancelada',
      }),
    );
    return { url: session.url, sessionId: session.sessionId, expiresAt: session.expiresAt };
  }

  /** `id` is the internal UUID (older clients may still send the gateway pm_ id). */
  async remove(userId: string, id: string): Promise<void> {
    rejectCash(id);
    const { customer, gatewayPmId } = await this.requireOwnership(userId, id);
    await withGatewayErrors(() => this.gateway.detachPaymentMethod(gatewayPmId));
    await this.prisma.paymentMethod.updateMany({
      where: { gatewayPaymentMethodId: gatewayPmId },
      data: { detachedAt: new Date() },
    });
    if (customer.defaultPaymentMethodId === gatewayPmId) {
      await this.prisma.paymentCustomer.update({
        where: { userId },
        data: { defaultPaymentMethodId: null },
      });
    }
  }

  async setDefault(userId: string, id: string): Promise<PaymentMethodView[]> {
    rejectCash(id);
    const { customer, gatewayPmId } = await this.requireOwnership(userId, id);
    await this.saveDefault(userId, customer.gatewayCustomerId, gatewayPmId);
    return this.list(userId);
  }

  /**
   * Resolves the payment-method id of a booking / ride for `userId` (no
   * gateway call). Returns null when it is unknown, removed or someone else's.
   */
  async resolve(
    userId: string,
    id: string | null | undefined,
  ): Promise<ResolvedPaymentMethod | null> {
    if (!id) return null;
    if (isCashMethod(id)) return { kind: 'CASH', id: CASH_PAYMENT_METHOD_ID };
    if (isTransferMethod(id)) return { kind: 'TRANSFER', id: TRANSFER_PAYMENT_METHOD_ID };
    if (isWalletMethod(id)) return { kind: 'WALLET', id: WALLET_PAYMENT_METHOD_ID };

    let row: PaymentMethod | null = null;
    if (UUID_RE.test(id)) {
      row = await this.prisma.paymentMethod.findUnique({ where: { id } });
    } else if (GATEWAY_PM_RE.test(id)) {
      row = await this.prisma.paymentMethod.findUnique({
        where: { gatewayPaymentMethodId: id },
      });
    }
    if (!row || row.userId !== userId || row.detachedAt) return null;
    return {
      kind: 'CARD',
      id: row.id,
      gatewayPaymentMethodId: row.gatewayPaymentMethodId,
      gatewayCustomerId: row.gatewayCustomerId,
    };
  }

  /** Internal id of a gateway card (null if never listed). */
  async internalIdOf(gatewayPaymentMethodId: string): Promise<string | null> {
    const row = await this.prisma.paymentMethod.findUnique({
      where: { gatewayPaymentMethodId },
    });
    return row?.id ?? null;
  }

  /** Upserts the gateway cards and marks the user's other cards as detached. */
  private async sync(
    userId: string,
    customerId: string,
    methods: SavedPaymentMethod[],
  ): Promise<PaymentMethod[]> {
    const rows: PaymentMethod[] = [];
    for (const m of methods) {
      const data = {
        brand: m.brand ? m.brand.slice(0, 30) : null,
        last4: m.last4 ? m.last4.slice(-4) : null,
        expMonth: m.expMonth,
        expYear: m.expYear,
        detachedAt: null,
      };
      rows.push(
        await this.prisma.paymentMethod.upsert({
          where: { gatewayPaymentMethodId: m.id },
          create: {
            userId,
            type: 'CARD',
            gateway: this.gateway.name,
            gatewayPaymentMethodId: m.id,
            gatewayCustomerId: customerId,
            ...data,
          },
          update: data,
        }),
      );
    }
    await this.prisma.paymentMethod.updateMany({
      where: {
        userId,
        detachedAt: null,
        gatewayPaymentMethodId: { notIn: methods.map((m) => m.id) },
      },
      data: { detachedAt: new Date() },
    });
    return rows;
  }

  private async saveDefault(userId: string, customerId: string, paymentMethodId: string) {
    await withGatewayErrors(() =>
      this.gateway.setDefaultPaymentMethod(customerId, paymentMethodId),
    );
    await this.prisma.paymentCustomer.update({
      where: { userId },
      data: { defaultPaymentMethodId: paymentMethodId },
    });
  }

  /** Maps the id to the user's gateway card, verifying ownership in the gateway. */
  private async requireOwnership(userId: string, id: string) {
    const customer = await this.prisma.paymentCustomer.findUnique({ where: { userId } });
    if (!customer) throw notFound();

    let gatewayPmId = id;
    if (UUID_RE.test(id)) {
      const row = await this.prisma.paymentMethod.findUnique({ where: { id } });
      if (!row || row.userId !== userId || row.detachedAt) throw notFound();
      gatewayPmId = row.gatewayPaymentMethodId;
    }
    const owner = await withGatewayErrors(() =>
      this.gateway.getPaymentMethodCustomer(gatewayPmId),
    );
    if (owner !== customer.gatewayCustomerId) throw notFound();
    return { customer, gatewayPmId };
  }

  private async ensureCustomer(userId: string): Promise<string> {
    const existing = await this.prisma.paymentCustomer.findUnique({ where: { userId } });
    if (existing) return existing.gatewayCustomerId;

    const gatewayCustomerId = await withGatewayErrors(() =>
      this.gateway.createCustomer({ userId }),
    );
    try {
      await this.prisma.paymentCustomer.create({
        data: { userId, gateway: this.gateway.name, gatewayCustomerId },
      });
      return gatewayCustomerId;
    } catch (error) {
      // Concurrent first setup: keep the row that won.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const row = await this.prisma.paymentCustomer.findUnique({ where: { userId } });
        if (row) return row.gatewayCustomerId;
      }
      throw error;
    }
  }
}

function cardView(r: PaymentMethod, isDefault: boolean): PaymentMethodView {
  return {
    id: r.id,
    type: 'CARD',
    brand: r.brand ?? 'unknown',
    last4: r.last4,
    expiryMonth: r.expMonth,
    expiryYear: r.expYear,
    isDefault,
  };
}

function cashView(isDefault: boolean): PaymentMethodView {
  return {
    id: CASH_PAYMENT_METHOD_ID,
    type: 'CASH',
    brand: 'cash',
    last4: null,
    expiryMonth: null,
    expiryYear: null,
    isDefault,
    privateRidesOnly: true,
  };
}

function rejectCash(id: string): void {
  if (isCashMethod(id) || isTransferMethod(id) || isWalletMethod(id)) {
    throw new BadRequestException({
      type: 'CASH_METHOD_NOT_EDITABLE',
      message: 'El efectivo, la transferencia y el saldo no se pueden modificar',
    });
  }
}

function notFound() {
  return new NotFoundException({
    type: 'PAYMENT_METHOD_NOT_FOUND',
    message: 'Método de pago no encontrado',
  });
}
