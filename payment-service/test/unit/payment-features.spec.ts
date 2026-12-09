import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/library';
import { MockPaymentGateway } from '../../src/infrastructure/gateways/mock.gateway';
import { StripeGateway } from '../../src/infrastructure/gateways/stripe.gateway';
import { PaymentMethodsService } from '../../src/modules/payments/payment-methods.service';
import { InvoicesService } from '../../src/modules/payments/invoices.service';
import { PayoutsService } from '../../src/modules/payouts/payouts.service';
import { ConsumersService, unwrap } from '../../src/modules/consumers/consumers.service';
import { AdminPaymentsService } from '../../src/modules/admin/admin-payments.service';
import {
  CASH_PAYMENT_METHOD_ID,
  TRANSFER_PAYMENT_METHOD_ID,
} from '../../src/modules/payments/payment-method.constants';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const DRIVER = '33333333-3333-4333-8333-333333333333';
const BOOKING = '44444444-4444-4444-8444-444444444444';
const TX = '55555555-5555-4555-8555-555555555555';
const UUID = /^[0-9a-f-]{36}$/;

/** In-memory prisma.paymentMethod (the subset PaymentMethodsService uses). */
function memPaymentMethods() {
  const _rows = new Map<string, any>();
  let seq = 0;
  const byWhere = (where: any) =>
    where.id
      ? _rows.get(where.id) ?? null
      : [..._rows.values()].find((r) => r.gatewayPaymentMethodId === where.gatewayPaymentMethodId) ?? null;
  return {
    _rows,
    findUnique: jest.fn(async ({ where }) => byWhere(where)),
    findMany: jest.fn(async ({ where }) =>
      [..._rows.values()].filter((r) => r.userId === where.userId && r.detachedAt === null),
    ),
    upsert: jest.fn(async ({ where, create, update }) => {
      const existing = byWhere(where);
      if (existing) return Object.assign(existing, update);
      seq += 1;
      const row = { id: `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`, createdAt: new Date(), ...create };
      _rows.set(row.id, row);
      return row;
    }),
    updateMany: jest.fn(async ({ where, data }) => {
      let count = 0;
      for (const r of _rows.values()) {
        const notIn: string[] | undefined = where.gatewayPaymentMethodId?.notIn;
        const eq: string | undefined = typeof where.gatewayPaymentMethodId === 'string' ? where.gatewayPaymentMethodId : undefined;
        if (where.userId && r.userId !== where.userId) continue;
        if (where.detachedAt === null && r.detachedAt !== null) continue;
        if (notIn && notIn.includes(r.gatewayPaymentMethodId)) continue;
        if (eq && r.gatewayPaymentMethodId !== eq) continue;
        Object.assign(r, data);
        count += 1;
      }
      return { count };
    }),
  };
}

const config = (values: Record<string, unknown> = {}) =>
  ({
    get: jest.fn((k: string) => values[k]),
    getOrThrow: jest.fn((k: string) => {
      if (values[k] === undefined) throw new Error(`missing ${k}`);
      return values[k];
    }),
  }) as any;

describe('PaymentMethodsService', () => {
  let rows: Map<string, any>;
  let prisma: any;
  let gateway: MockPaymentGateway;
  let service: PaymentMethodsService;
  const bankTransfer = { accountDetails: async () => 'Banco Pichincha · Ahorros 220000' };

  beforeEach(() => {
    rows = new Map();
    prisma = {
      paymentCustomer: {
        findUnique: jest.fn(async ({ where }) => rows.get(where.userId) ?? null),
        create: jest.fn(async ({ data }) => {
          rows.set(data.userId, { defaultPaymentMethodId: null, ...data });
          return rows.get(data.userId);
        }),
        update: jest.fn(async ({ where, data }) => {
          const r = { ...rows.get(where.userId), ...data };
          rows.set(where.userId, r);
          return r;
        }),
      },
      paymentMethod: memPaymentMethods(),
    };
    gateway = new MockPaymentGateway();
    service = new PaymentMethodsService(prisma, config(), gateway, bankTransfer as any);
  });

  it('lists only CASH (default, never calls the gateway) for a user without customer', async () => {
    const spy = jest.spyOn(gateway, 'listPaymentMethods');
    expect(await service.list(USER)).toEqual([
      expect.objectContaining({ id: CASH_PAYMENT_METHOD_ID, type: 'CASH', isDefault: true }),
      expect.objectContaining({
        id: TRANSFER_PAYMENT_METHOD_ID,
        type: 'TRANSFER',
        isDefault: false,
        bookingsOnly: true,
        instructions: 'Banco Pichincha · Ahorros 220000',
      }),
    ]);
    expect(spy).not.toHaveBeenCalled();
  });

  it('setup creates the customer and returns the hosted URL; first card becomes default', async () => {
    const setup = await service.createSetup(USER);
    expect(setup.url).toMatch(/^https:\/\//);
    expect(rows.get(USER).gatewayCustomerId).toMatch(/^mock_cus_/);

    const list = await service.list(USER);
    expect(list).toHaveLength(3);
    expect(list[0]).toMatchObject({ type: 'CARD', brand: 'visa', last4: '4242', isDefault: true });
    expect(list[0].id).toMatch(UUID);
    expect(list[1]).toMatchObject({ id: CASH_PAYMENT_METHOD_ID, type: 'CASH', isDefault: false });
    // The internal id is stable across listings and maps to the gateway card.
    expect((await service.list(USER))[0].id).toBe(list[0].id);
    const pm = prisma.paymentMethod._rows.get(list[0].id);
    expect(rows.get(USER).defaultPaymentMethodId).toBe(pm.gatewayPaymentMethodId);
    expect(await service.resolve(USER, list[0].id)).toMatchObject({
      kind: 'CARD',
      gatewayPaymentMethodId: pm.gatewayPaymentMethodId,
      gatewayCustomerId: rows.get(USER).gatewayCustomerId,
    });
    expect(await service.resolve(OTHER, list[0].id)).toBeNull();
    expect(await service.resolve(OTHER, CASH_PAYMENT_METHOD_ID)).toEqual({ kind: 'CASH', id: CASH_PAYMENT_METHOD_ID });
  });

  it('keeps listing CASH and cached cards when the gateway is down', async () => {
    await service.createSetup(USER);
    const card = (await service.list(USER))[0];
    jest.spyOn(gateway, 'listPaymentMethods').mockRejectedValue(new Error('stripe down'));
    const list = await service.list(USER);
    expect(list.map((m) => m.id)).toEqual([card.id, CASH_PAYMENT_METHOD_ID, TRANSFER_PAYMENT_METHOD_ID]);
  });

  it('CASH cannot be removed or made default', async () => {
    await expect(service.remove(USER, CASH_PAYMENT_METHOD_ID)).rejects.toThrow(BadRequestException);
    await expect(service.setDefault(USER, CASH_PAYMENT_METHOD_ID)).rejects.toThrow(BadRequestException);
    await expect(service.remove(USER, TRANSFER_PAYMENT_METHOD_ID)).rejects.toThrow(BadRequestException);
    expect(await service.resolve(USER, TRANSFER_PAYMENT_METHOD_ID)).toEqual({
      kind: 'TRANSFER',
      id: TRANSFER_PAYMENT_METHOD_ID,
    });
  });

  it('set default / delete reject cards of another customer', async () => {
    await service.createSetup(USER);
    await service.createSetup(OTHER);
    const otherCard = (await service.list(OTHER))[0];
    await expect(service.setDefault(USER, otherCard.id)).rejects.toThrow(NotFoundException);
    await expect(service.remove(USER, otherCard.id)).rejects.toThrow(NotFoundException);
  });

  it('delete detaches the card and clears the default', async () => {
    await service.createSetup(USER);
    const card = (await service.list(USER))[0];
    await service.remove(USER, card.id);
    expect((await service.list(USER)).map((m) => m.type)).toEqual(['CASH', 'TRANSFER']);
    expect(rows.get(USER).defaultPaymentMethodId).toBeNull();
    expect(await service.resolve(USER, card.id)).toBeNull();
  });

  it('with a dummy Stripe key fails fast with 503 PAYMENT_GATEWAY_UNAVAILABLE', async () => {
    const stripe = new StripeGateway(config({ STRIPE_SECRET_KEY: 'sk_test_dummy' }));
    expect(stripe.isConfigured()).toBe(false);
    const svc = new PaymentMethodsService(prisma, config(), stripe, bankTransfer as any);
    const err = await svc.createSetup(USER).catch((e) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect(err.getResponse()).toMatchObject({ type: 'PAYMENT_GATEWAY_UNAVAILABLE' });
    // charges/refunds degrade to FAILED results instead of throwing
    await expect(stripe.charge({ amount: 1, currency: 'USD' })).resolves.toMatchObject({ status: 'FAILED' });
    await expect(stripe.refund({ gatewayRef: 'pi_x', amount: 1 })).resolves.toMatchObject({
      status: 'FAILED',
      error: expect.stringContaining('STRIPE_SECRET_KEY'),
    });
  });
});

const bankTransfer = { accountDetails: async () => null };

describe('InvoicesService', () => {
  const tx = {
    id: TX,
    userId: USER,
    amount: new Decimal(2.5),
    currency: 'USD',
    status: 'SUCCEEDED',
    type: 'CHARGE',
    bookingId: BOOKING,
    deletedAt: null,
    createdAt: new Date('2026-11-17T15:00:00Z'),
  };
  let prisma: any;
  let service: InvoicesService;
  let invoice: any;

  beforeEach(() => {
    invoice = null;
    prisma = {
      transaction: { findUnique: jest.fn().mockResolvedValue(tx) },
      invoice: {
        findFirst: jest.fn(async () => invoice),
        create: jest.fn(async ({ data }) => (invoice = { id: 'inv-1', createdAt: new Date(), ...data })),
        findUnique: jest.fn(async () => (invoice ? { ...invoice, transaction: tx } : null)),
      },
    };
    service = new InvoicesService(prisma, config({ JWT_ACCESS_SECRET: 'x'.repeat(40) }));
  });

  it('returns a signed URL for the owner and renders it', async () => {
    const res = await service.getInvoiceLink(TX, { userId: USER, role: 'PASSENGER' }, 'http://h:8000');
    expect(res.invoiceNumber).toBe('RKY-20261117-55555555');
    const url = new URL(res.url);
    expect(url.pathname).toBe('/api/v1/payments/invoices/inv-1/document');
    const html = await service.renderDocument(
      'inv-1',
      url.searchParams.get('exp')!,
      url.searchParams.get('sig')!,
    );
    expect(html).toContain('$2.50 USD');
  });

  it('rejects other passengers and tampered links', async () => {
    await expect(
      service.getInvoiceLink(TX, { userId: OTHER, role: 'PASSENGER' }, 'http://h'),
    ).rejects.toThrow(ForbiddenException);
    const res = await service.getInvoiceLink(TX, { userId: USER, role: 'PASSENGER' }, 'http://h');
    const url = new URL(res.url);
    await expect(
      service.renderDocument('inv-1', String(Number(url.searchParams.get('exp')) + 60), url.searchParams.get('sig')!),
    ).rejects.toThrow(ForbiddenException);
  });

  it('refuses invoices for unfinished payments', async () => {
    prisma.transaction.findUnique.mockResolvedValue({ ...tx, status: 'PROCESSING' });
    await expect(
      service.getInvoiceLink(TX, { userId: USER, role: 'PASSENGER' }, 'http://h'),
    ).rejects.toThrow(ConflictException);
  });
});

describe('PayoutsService.requestPayout', () => {
  let prisma: any;
  let service: PayoutsService;
  const earnings = { settle: jest.fn().mockResolvedValue(0) } as any;

  beforeEach(() => {
    prisma = {
      driverBalance: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUnique: jest.fn().mockResolvedValue({ available: new Decimal(3) }),
      },
      payout: {
        create: jest.fn(async ({ data }) => ({
          id: 'po-1',
          createdAt: new Date('2026-11-17T10:00:00Z'),
          processedAt: null,
          ...data,
          amount: new Decimal(data.amount),
        })),
      },
      outboxEvent: { create: jest.fn() },
    };
    prisma.$transaction = jest.fn(async (fn: (tx: any) => unknown) => fn(prisma));
    service = new PayoutsService(prisma, earnings, config({ MIN_PAYOUT_AMOUNT: 5 }), new MockPaymentGateway());
  });

  it('holds the amount and returns the driver-app shape', async () => {
    const res = await service.requestPayout(DRIVER, 12.5);
    expect(prisma.driverBalance.updateMany).toHaveBeenCalledWith({
      where: { driverId: DRIVER, available: { gte: 12.5 } },
      data: { available: { decrement: 12.5 } },
    });
    expect(res).toEqual({
      id: 'po-1',
      amount: 12.5,
      currency: 'USD',
      status: 'REQUESTED',
      source: 'DRIVER_REQUEST',
      requestedAt: '2026-11-17T10:00:00.000Z',
      processedAt: null,
      bankAccount: null,
    });
  });

  it('rejects amounts below the minimum and above the available balance', async () => {
    await expect(service.requestPayout(DRIVER, 2)).rejects.toThrow(BadRequestException);
    prisma.driverBalance.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.requestPayout(DRIVER, 50)).rejects.toThrow(ConflictException);
    expect(prisma.payout.create).not.toHaveBeenCalled();
  });
});

describe('payment ConsumersService', () => {
  it('unwraps the booking-service envelope', () => {
    expect(unwrap({ event_type: 'x', payload: { bookingId: BOOKING } })).toEqual({ bookingId: BOOKING });
    expect(unwrap({ bookingId: BOOKING })).toEqual({ bookingId: BOOKING });
  });

  it('booking.no_show charges the fee with the producer driver share', async () => {
    const payments = { charge: jest.fn() };
    const svc = new ConsumersService({} as any, payments as any, {} as any, {} as any);
    await svc.onBookingNoShow(
      unwrap({
        event_type: 'booking.no_show',
        payload: { bookingId: BOOKING, userId: USER, driverId: DRIVER, noShowFee: '1.50', driverEarning: '1.20' },
      }),
    );
    expect(payments.charge).toHaveBeenCalledWith(
      expect.objectContaining({ bookingId: BOOKING, userId: USER, driverId: DRIVER, amount: 1.5 }),
      { earningType: 'NO_SHOW', driverAmount: 1.2 },
    );
  });

  it('booking.cancelled is delegated to the booking saga', async () => {
    const saga = { onBookingCancelled: jest.fn() };
    const svc = new ConsumersService({} as any, {} as any, {} as any, {} as any, saga as any);
    const p = { bookingId: BOOKING, userId: USER, transactionId: TX, refundAmount: '2.1', policy: 'PARTIAL' };
    await svc.onBookingCancelled(p);
    expect(saga.onBookingCancelled).toHaveBeenCalledWith(p);
  });
});

describe('payment ConsumersService (dispatch)', () => {
  const REQ = '66666666-6666-4666-8666-666666666666';
  const completed = {
    event_type: 'dispatch.completed',
    payload: {
      request_id: REQ, passenger_id: USER, driver_id: DRIVER, fare: '7.40', final_fare: '7.40',
      currency: 'USD', payment_method_id: null, distance_km: 3.2,
    },
  };

  it('dispatch.completed charges the default card with a request-scoped idempotency key', async () => {
    const payments = { charge: jest.fn().mockResolvedValue({ id: 'tx', status: 'FAILED' }) };
    const prisma = {
      paymentCustomer: {
        findUnique: jest.fn().mockResolvedValue({ gatewayCustomerId: 'cus_1', defaultPaymentMethodId: 'pm_1' }),
      },
    };
    const svc = new ConsumersService({} as any, payments as any, {} as any, prisma as any);
    await svc.onDispatchCompleted(unwrap(completed));
    expect(payments.charge).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: USER, driverId: DRIVER, amount: 7.4, customerId: 'cus_1', paymentMethodId: 'pm_1',
        idempotencyKey: `charge:dispatch_completed:${REQ}`,
      }),
      { earningType: 'PRIVATE_RIDE', metadata: { dispatchRequestId: REQ, source: 'dispatch_completed' } },
    );
  });

  it('dispatch.completed without any card is a cash ride: no charge, earning + commission owed', async () => {
    const payments = { charge: jest.fn() };
    const earnings = { recordTripEarning: jest.fn().mockResolvedValue({ driverAmount: 5.92, platformAmount: 1.48 }) };
    const prisma = {
      paymentCustomer: { findUnique: jest.fn().mockResolvedValue(null) },
      transaction: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }) => ({ id: TX, ...data })),
      },
    };
    const svc = new ConsumersService({} as any, payments as any, {} as any, prisma as any, undefined, undefined, earnings as any);
    await svc.onDispatchCompleted(unwrap(completed));
    expect(payments.charge).not.toHaveBeenCalled();
    expect(prisma.transaction.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        gateway: 'CASH', status: 'SUCCEEDED', amount: 7.4, driverId: DRIVER,
        idempotencyKey: `charge:dispatch_completed:${REQ}`,
      }),
    });
    expect(earnings.recordTripEarning).toHaveBeenCalledWith(
      expect.objectContaining({ driverId: DRIVER, transactionId: TX, type: 'PRIVATE_RIDE', fare: 7.4, cash: true }),
    );
  });

  it('dispatch.completed with an internal card id charges that card', async () => {
    const payments = { charge: jest.fn().mockResolvedValue({ id: 'tx', status: 'FAILED' }) };
    const methods = {
      resolve: jest.fn().mockResolvedValue({ kind: 'CARD', id: 'x', gatewayPaymentMethodId: 'pm_7', gatewayCustomerId: 'cus_7' }),
    };
    const prisma = { paymentCustomer: { findUnique: jest.fn().mockResolvedValue(null) } };
    const svc = new ConsumersService({} as any, payments as any, {} as any, prisma as any, undefined, methods as any);
    await svc.onDispatchCompleted(
      unwrap({ ...completed, payload: { ...completed.payload, payment_method_id: '77777777-7777-4777-8777-777777777777' } }),
    );
    expect(payments.charge).toHaveBeenCalledWith(
      expect.objectContaining({ paymentMethodId: 'pm_7', customerId: 'cus_7' }),
      expect.anything(),
    );
  });

  it('dispatch.cancelled charges only a positive cancellation fee', async () => {
    const payments = { charge: jest.fn().mockResolvedValue({ id: 'tx', status: 'SUCCEEDED' }) };
    const prisma = { paymentCustomer: { findUnique: jest.fn().mockResolvedValue(null) } };
    const svc = new ConsumersService({} as any, payments as any, {} as any, prisma as any);
    const base = { request_id: REQ, passenger_id: USER, driver_id: DRIVER, cancelled_by: 'CLIENT', currency: 'USD' };
    await svc.onDispatchCancelled({ ...base, cancellation_fee: '0.00' });
    expect(payments.charge).not.toHaveBeenCalled();
    await svc.onDispatchCancelled({ ...base, cancellation_fee: '1.48', payment_method_id: 'pm_9' });
    expect(payments.charge).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 1.48, paymentMethodId: 'pm_9', idempotencyKey: `charge:dispatch_cancelled:${REQ}` }),
      expect.objectContaining({ earningType: 'CANCELLATION_FEE' }),
    );
  });
});

describe('AdminPaymentsService', () => {
  it('lists payments in the admin-web shape', async () => {
    const created = new Date('2026-11-17T12:00:00Z');
    const prisma = {
      transaction: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: TX, bookingId: BOOKING, userId: USER, driverId: DRIVER, type: 'CHARGE',
            amount: new Decimal(4), currency: 'USD', gateway: 'STRIPE', gatewayRef: 'pi_1',
            status: 'REVERSED', metadata: {}, createdAt: created, updatedAt: created, deletedAt: null,
            refunds: [{ id: 'r', amount: new Decimal(4), status: 'SUCCEEDED', reason: 'x', createdAt: created }],
          },
        ]),
        count: jest.fn().mockResolvedValue(41),
      },
    };
    const svc = new AdminPaymentsService(prisma as any, {} as any, { signedPath: () => ({ url: '/r' }) } as any);
    const res = await svc.list({ page: 2, limit: 20, status: 'REFUNDED', from: '2026-11-01' });
    expect(res).toMatchObject({ total: 41, page: 2, limit: 20, totalPages: 3 });
    expect(res.data[0]).toMatchObject({
      id: TX, bookingId: BOOKING, amount: 4, method: 'CARD', status: 'REFUNDED',
      refundedAmount: 4, refundedAt: created, refundReason: 'x',
    });
    const where = prisma.transaction.findMany.mock.calls[0][0].where;
    expect(where.status).toEqual({ in: ['REVERSED'] });
    expect(where.createdAt.gte.toISOString()).toBe('2026-11-01T05:00:00.000Z');
  });
});
