import { Decimal } from '@prisma/client/runtime/library';
import { Prisma } from '@prisma/client';
import { BookingSagaService, RetryLaterError } from '../../src/modules/consumers/booking-saga.service';
import { PaymentsService } from '../../src/modules/payments/payments.service';
import { StripeGateway } from '../../src/infrastructure/gateways/stripe.gateway';
import { EarningsService, cashCollectedSourceId } from '../../src/modules/earnings/earnings.service';
import {
  CASH_PAYMENT_METHOD_ID,
  TRANSFER_PAYMENT_METHOD_ID,
  WALLET_PAYMENT_METHOD_ID,
} from '../../src/modules/payments/payment-method.constants';

const USER = '11111111-1111-4111-8111-111111111111';
const DRIVER = '33333333-3333-4333-8333-333333333333';
const BOOKING = '44444444-4444-4444-8444-444444444444';
const ROUTE = '66666666-6666-4666-8666-666666666666';
const CARD_ID = '77777777-7777-4777-8777-777777777777';
const KEY = `booking:${BOOKING}`;

const config = (values: Record<string, unknown> = {}) =>
  ({
    get: jest.fn((k: string) => values[k]),
    getOrThrow: jest.fn((k: string) => {
      if (values[k] === undefined) throw new Error(`missing ${k}`);
      return values[k];
    }),
  }) as any;

/** In-memory prisma: transactions (unique id + idempotencyKey) and outbox. */
function memPrisma() {
  const txs = new Map<string, any>();
  const outbox: any[] = [];
  let seq = 0;
  const find = (where: any) =>
    where.id ? txs.get(where.id) ?? null : [...txs.values()].find((t) => t.idempotencyKey === where.idempotencyKey) ?? null;
  const prisma: any = {
    txs,
    outbox,
    transaction: {
      findUnique: jest.fn(async ({ where }) => find(where)),
      create: jest.fn(async ({ data }) => {
        if (data.idempotencyKey && find({ idempotencyKey: data.idempotencyKey })) {
          throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' });
        }
        seq += 1;
        const row = {
          id: `aaaaaaaa-0000-4000-8000-${String(seq).padStart(12, '0')}`,
          driverId: null,
          gatewayRef: null,
          metadata: null,
          createdAt: new Date(),
          ...data,
          amount: new Decimal(data.amount),
        };
        txs.set(row.id, row);
        return row;
      }),
      update: jest.fn(async ({ where, data }) => Object.assign(txs.get(where.id), data)),
    },
    outboxEvent: {
      create: jest.fn(async ({ data }) => outbox.push(data)),
      createMany: jest.fn(async ({ data }) => outbox.push(...data)),
      findFirst: jest.fn(async ({ where }) =>
        outbox.find((e) => e.aggregateId === where.aggregateId && e.eventType === where.eventType) ?? null,
      ),
    },
    paymentCustomer: { findUnique: jest.fn().mockResolvedValue(null) },
    feeConfig: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  // Like Postgres: a failing transaction leaves no rows behind.
  prisma.$transaction = jest.fn(async (fn: (db: any) => unknown) => {
    const txSnapshot = new Map(txs);
    const outboxSize = outbox.length;
    try {
      return await fn(prisma);
    } catch (error) {
      txs.clear();
      txSnapshot.forEach((v, k) => txs.set(k, v));
      outbox.length = outboxSize;
      throw error;
    }
  });
  return prisma;
}

const created = (paymentMethodId: string, lockedFare = '2.50') => ({
  bookingId: BOOKING,
  userId: USER,
  tripInstanceId: '88888888-8888-4888-8888-888888888888',
  routeId: ROUTE,
  driverId: DRIVER,
  seats: 1,
  lockedFare,
  currency: 'USD',
  paymentMethodId,
});

describe('BookingSagaService', () => {
  let prisma: any;
  let payments: { charge: jest.Mock };
  let methods: { resolve: jest.Mock };
  let refunds: { createRefund: jest.Mock };
  let earnings: { record: jest.Mock; recordTripEarning: jest.Mock; driverPctFor: jest.Mock };
  let receipts: { exists: jest.Mock };
  let wallet: { debit: jest.Mock; credit: jest.Mock; notifyForfeited: jest.Mock };
  let params: { cancelCreditMinHours: jest.Mock };
  let saga: BookingSagaService;

  beforeEach(() => {
    prisma = memPrisma();
    payments = { charge: jest.fn() };
    methods = {
      resolve: jest.fn(async (userId: string, id: string) => {
        if (id === CASH_PAYMENT_METHOD_ID) return { kind: 'CASH', id };
        if (id === TRANSFER_PAYMENT_METHOD_ID) return { kind: 'TRANSFER', id };
        if (id === WALLET_PAYMENT_METHOD_ID) return { kind: 'WALLET', id };
        if (id === CARD_ID && userId === USER) {
          return { kind: 'CARD', id, gatewayPaymentMethodId: 'pm_1', gatewayCustomerId: 'cus_1' };
        }
        return null;
      }),
    };
    refunds = { createRefund: jest.fn().mockResolvedValue({ id: 'rf-1', status: 'SUCCEEDED' }) };
    earnings = {
      record: jest.fn().mockResolvedValue(true),
      recordTripEarning: jest.fn().mockResolvedValue({ driverAmount: 2, platformAmount: 0.5 }),
      driverPctFor: jest.fn().mockResolvedValue(0.8),
    };
    receipts = { exists: jest.fn().mockReturnValue(true) };
    wallet = { debit: jest.fn().mockResolvedValue({}), credit: jest.fn().mockResolvedValue({}), notifyForfeited: jest.fn() };
    params = { cancelCreditMinHours: jest.fn().mockResolvedValue(3) };
    saga = new BookingSagaService(prisma, payments as any, methods as any, refunds as any, earnings as any, receipts as any, wallet as any, params as any);
  });

  describe('booking.created', () => {
    it('CASH → PENDING_COLLECTION transaction + payment.succeeded, no gateway call', async () => {
      await saga.onBookingCreated(created(CASH_PAYMENT_METHOD_ID));
      expect(payments.charge).not.toHaveBeenCalled();
      const tx = [...prisma.txs.values()][0];
      expect(tx).toMatchObject({ gateway: 'CASH', status: 'PENDING_COLLECTION', idempotencyKey: KEY, bookingId: BOOKING });
      expect(Number(tx.amount)).toBe(2.5);
      expect(prisma.outbox).toEqual([
        expect.objectContaining({
          eventType: 'payment.succeeded',
          aggregateId: tx.id,
          payload: expect.objectContaining({
            bookingId: BOOKING, transactionId: tx.id, userId: USER, paymentMethod: 'CASH', amount: 2.5,
          }),
        }),
      ]);
    });

    it('TRANSFER with reference/receipt → PENDING_VERIFICATION + payment.succeeded (booking confirmed)', async () => {
      await saga.onBookingCreated({
        ...created(TRANSFER_PAYMENT_METHOD_ID),
        transferReference: ' 0012345 ',
        transferReceiptId: 'aaaaaaaa-1111-4111-8111-111111111111.jpg',
      });
      expect(payments.charge).not.toHaveBeenCalled();
      const tx = [...prisma.txs.values()][0];
      expect(tx).toMatchObject({ gateway: 'TRANSFER', status: 'PENDING_VERIFICATION', idempotencyKey: KEY });
      expect(tx.metadata).toMatchObject({
        paymentMethod: 'TRANSFER',
        transferReference: '0012345',
        transferReceiptId: 'aaaaaaaa-1111-4111-8111-111111111111.jpg',
      });
      expect(prisma.outbox).toEqual([
        expect.objectContaining({
          eventType: 'payment.succeeded',
          payload: expect.objectContaining({ paymentMethod: 'TRANSFER', paymentMethodId: TRANSFER_PAYMENT_METHOD_ID }),
        }),
      ]);
    });

    it('TRANSFER without reference nor a valid receipt → payment.failed', async () => {
      receipts.exists.mockReturnValue(false);
      await saga.onBookingCreated({ ...created(TRANSFER_PAYMENT_METHOD_ID), transferReceiptId: 'nope.jpg' });
      expect(prisma.outbox).toEqual([
        expect.objectContaining({
          eventType: 'payment.failed',
          payload: expect.objectContaining({ reason: 'TRANSFER_PROOF_MISSING' }),
        }),
      ]);
    });

    it('WALLET → debits the balance, SUCCEEDED + payment.succeeded', async () => {
      await saga.onBookingCreated(created(WALLET_PAYMENT_METHOD_ID));
      const tx = [...prisma.txs.values()][0];
      expect(tx).toMatchObject({ gateway: 'WALLET', status: 'SUCCEEDED' });
      expect(wallet.debit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: USER, amount: 2.5, bookingId: BOOKING }));
      expect(prisma.outbox[0]).toMatchObject({ eventType: 'payment.succeeded', payload: expect.objectContaining({ paymentMethod: 'WALLET' }) });
    });

    it('WALLET with insufficient balance → payment.failed INSUFFICIENT_BALANCE', async () => {
      const { InsufficientBalanceError } = jest.requireActual('../../src/modules/payments/wallet.service');
      wallet.debit.mockRejectedValue(new InsufficientBalanceError(1));
      await saga.onBookingCreated(created(WALLET_PAYMENT_METHOD_ID));
      expect(prisma.outbox).toEqual([
        expect.objectContaining({ eventType: 'payment.failed', payload: expect.objectContaining({ reason: 'INSUFFICIENT_BALANCE' }) }),
      ]);
    });

    it('is idempotent on redelivery', async () => {
      await saga.onBookingCreated(created(CASH_PAYMENT_METHOD_ID));
      await saga.onBookingCreated(created(CASH_PAYMENT_METHOD_ID));
      expect(prisma.txs.size).toBe(1);
      expect(prisma.outbox).toHaveLength(1);
    });

    it('re-emits a missing outcome event on redelivery', async () => {
      await saga.onBookingCreated(created(CASH_PAYMENT_METHOD_ID));
      prisma.outbox.length = 0; // crash between charge and outbox write
      await saga.onBookingCreated(created(CASH_PAYMENT_METHOD_ID));
      expect(prisma.outbox).toEqual([expect.objectContaining({ eventType: 'payment.succeeded' })]);
    });

    it('CARD → charges the lockedFare with key booking:{id}, without driver earning yet', async () => {
      payments.charge.mockResolvedValue({ id: 'tx-card', status: 'SUCCEEDED' });
      await saga.onBookingCreated(created(CARD_ID));
      expect(payments.charge).toHaveBeenCalledWith(
        {
          bookingId: BOOKING, userId: USER, amount: 2.5, currency: 'USD',
          customerId: 'cus_1', paymentMethodId: 'pm_1', idempotencyKey: KEY, routeId: ROUTE,
        },
        expect.objectContaining({
          eventPayload: { paymentMethod: 'CARD', paymentMethodId: CARD_ID },
          metadata: expect.objectContaining({ driverId: DRIVER, paymentMethodId: CARD_ID }),
        }),
      );
      expect(payments.charge.mock.calls[0][0]).not.toHaveProperty('driverId');
    });

    it('unknown / foreign payment method → FAILED transaction + payment.failed', async () => {
      await saga.onBookingCreated(created('99999999-9999-4999-8999-999999999999'));
      expect(payments.charge).not.toHaveBeenCalled();
      const tx = [...prisma.txs.values()][0];
      expect(tx).toMatchObject({ status: 'FAILED', idempotencyKey: KEY });
      expect(prisma.outbox).toEqual([
        expect.objectContaining({
          eventType: 'payment.failed',
          payload: expect.objectContaining({ bookingId: BOOKING, transactionId: tx.id, userId: USER, reason: 'PAYMENT_METHOD_NOT_FOUND' }),
        }),
      ]);
    });

    it('CARD with a dummy Stripe key ends in a clean payment.failed (real PaymentsService)', async () => {
      const stripe = new StripeGateway(config({ STRIPE_SECRET_KEY: 'sk_test_dummy' }));
      const realPayments = new PaymentsService(prisma, stripe, earnings as any);
      saga = new BookingSagaService(prisma, realPayments, methods as any, refunds as any, earnings as any, receipts as any, wallet as any, params as any);
      await saga.onBookingCreated(created(CARD_ID));
      const tx = [...prisma.txs.values()][0];
      expect(tx).toMatchObject({ status: 'FAILED', idempotencyKey: KEY, driverId: undefined });
      expect(prisma.outbox).toEqual([
        expect.objectContaining({
          eventType: 'payment.failed',
          payload: expect.objectContaining({
            bookingId: BOOKING, transactionId: tx.id, userId: USER, paymentMethod: 'CARD',
            reason: expect.stringContaining('STRIPE_SECRET_KEY'),
          }),
        }),
      ]);
      expect(earnings.record).not.toHaveBeenCalled();
      // Redelivery does not call the gateway again.
      await saga.onBookingCreated(created(CARD_ID));
      expect(prisma.txs.size).toBe(1);
      expect(prisma.outbox).toHaveLength(1);
    });
  });

  describe('booking.cancelled', () => {
    it('cash booking: transaction CANCELLED, nothing refunded', async () => {
      await saga.onBookingCreated(created(CASH_PAYMENT_METHOD_ID));
      const tx = [...prisma.txs.values()][0];
      await saga.onBookingCancelled({ bookingId: BOOKING, userId: USER, transactionId: tx.id, refundAmount: '2.50', policy: 'FULL_REFUND' });
      expect(tx.status).toBe('CANCELLED');
      expect(refunds.createRefund).not.toHaveBeenCalled();
    });

    it('paid card booking: refunds refundAmount (found by booking key when transactionId is empty)', async () => {
      const tx = await prisma.transaction.create({
        data: { bookingId: BOOKING, userId: USER, amount: 3, currency: 'USD', gateway: 'STRIPE', status: 'SUCCEEDED', idempotencyKey: KEY },
      });
      await saga.onBookingCancelled({ bookingId: BOOKING, userId: USER, transactionId: '', refundAmount: '2.1', policy: 'PARTIAL' });
      expect(refunds.createRefund).toHaveBeenCalledWith(
        expect.objectContaining({ transactionId: tx.id, amount: 2.1, idempotencyKey: `refund:booking_cancelled:${BOOKING}` }),
      );
    });

    it('before booking.created: CANCELLED placeholder blocks the late charge', async () => {
      await saga.onBookingCancelled({ bookingId: BOOKING, userId: USER, transactionId: '', refundAmount: '2.5' });
      expect([...prisma.txs.values()][0]).toMatchObject({ status: 'CANCELLED', idempotencyKey: KEY });
      await saga.onBookingCreated(created(CARD_ID));
      expect(payments.charge).not.toHaveBeenCalled();
      expect(prisma.outbox).toHaveLength(0);
    });

    const hoursFromNow = (h: number) => new Date(Date.now() + h * 3600 * 1000).toISOString();

    it('passenger cancels card booking ≥ 3 h before → fare credited to wallet, no gateway refund', async () => {
      await prisma.transaction.create({
        data: { bookingId: BOOKING, userId: USER, amount: 3, currency: 'USD', gateway: 'STRIPE', status: 'SUCCEEDED', idempotencyKey: KEY },
      });
      await saga.onBookingCancelled({
        bookingId: BOOKING, userId: USER, refundAmount: '3', cancelledByRole: 'CLIENT', departureAt: hoursFromNow(5),
      });
      expect(refunds.createRefund).not.toHaveBeenCalled();
      expect(wallet.credit).toHaveBeenCalledWith(
        expect.objectContaining({ userId: USER, amount: 3, type: 'CANCELLATION_CREDIT', idempotencyKey: `wallet:booking_cancel:${BOOKING}` }),
      );
    });

    it('passenger cancels < 3 h before → fare forfeited (notice, no credit)', async () => {
      await prisma.transaction.create({
        data: { bookingId: BOOKING, userId: USER, amount: 3, currency: 'USD', gateway: 'WALLET', status: 'SUCCEEDED', idempotencyKey: KEY },
      });
      await saga.onBookingCancelled({
        bookingId: BOOKING, userId: USER, refundAmount: '3', cancelledByRole: 'CLIENT', departureAt: hoursFromNow(1),
      });
      expect(wallet.credit).not.toHaveBeenCalled();
      expect(wallet.notifyForfeited).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ amount: 3, minHours: 3 }));
    });

    it('system cancellation of a verified transfer → full credit', async () => {
      await prisma.transaction.create({
        data: { bookingId: BOOKING, userId: USER, amount: 2.5, currency: 'USD', gateway: 'TRANSFER', status: 'SUCCEEDED', idempotencyKey: KEY },
      });
      await saga.onBookingCancelled({ bookingId: BOOKING, userId: USER, refundAmount: '2.5', reason: 'MIN_PASSENGERS_NOT_MET' });
      expect(wallet.credit).toHaveBeenCalledWith(expect.objectContaining({ amount: 2.5, type: 'SYSTEM_CANCELLATION_CREDIT' }));
    });

    it('unverified transfer: credit due remembered for the review, status unchanged', async () => {
      const tx = await prisma.transaction.create({
        data: { bookingId: BOOKING, userId: USER, amount: 2.5, currency: 'USD', gateway: 'TRANSFER', status: 'PENDING_VERIFICATION', idempotencyKey: KEY },
      });
      await saga.onBookingCancelled({
        bookingId: BOOKING, userId: USER, refundAmount: '2.5', cancelledByRole: 'CLIENT', departureAt: hoursFromNow(10),
      });
      expect(tx.status).toBe('PENDING_VERIFICATION');
      expect(tx.metadata).toMatchObject({ creditDue: 2.5 });
      expect(wallet.credit).not.toHaveBeenCalled();
    });

    it('card charge still in flight → retry later', async () => {
      await prisma.transaction.create({
        data: { bookingId: BOOKING, userId: USER, amount: 3, currency: 'USD', gateway: 'STRIPE', status: 'PROCESSING', idempotencyKey: KEY },
      });
      await expect(
        saga.onBookingCancelled({ bookingId: BOOKING, userId: USER, refundAmount: '3' }),
      ).rejects.toBeInstanceOf(RetryLaterError);
    });
  });

  describe('booking.completed', () => {
    it('cash: collected (SUCCEEDED) + trip earning with commission owed', async () => {
      await saga.onBookingCreated(created(CASH_PAYMENT_METHOD_ID));
      const tx = [...prisma.txs.values()][0];
      await saga.onBookingCompleted({ bookingId: BOOKING, driverId: DRIVER, routeId: ROUTE, transactionId: tx.id });
      expect(tx).toMatchObject({ status: 'SUCCEEDED', driverId: DRIVER });
      expect(earnings.recordTripEarning).toHaveBeenCalledWith({
        driverId: DRIVER, transactionId: tx.id, bookingId: BOOKING, type: 'TRIP',
        fare: 2.5, currency: 'USD', cash: true, routeId: ROUTE,
      });
    });

    it('card: trip earning, driver linked for later refund reversals', async () => {
      const tx = await prisma.transaction.create({
        data: { bookingId: BOOKING, userId: USER, amount: 2.5, currency: 'USD', gateway: 'STRIPE', status: 'SUCCEEDED', idempotencyKey: KEY },
      });
      await saga.onBookingCompleted({ bookingId: BOOKING, driverId: DRIVER, transactionId: tx.id });
      expect(tx.driverId).toBe(DRIVER);
      expect(earnings.recordTripEarning).toHaveBeenCalledWith(expect.objectContaining({ cash: false, fare: 2.5 }));
    });

    it('unpaid booking: no earning', async () => {
      await saga.onBookingCompleted({ bookingId: BOOKING, driverId: DRIVER });
      expect(earnings.recordTripEarning).not.toHaveBeenCalled();
    });
  });

  describe('booking.no_show', () => {
    it('paid card booking: refunds fare − fee and records the NO_SHOW earning', async () => {
      const tx = await prisma.transaction.create({
        data: { bookingId: BOOKING, userId: USER, amount: 3, currency: 'USD', gateway: 'STRIPE', status: 'SUCCEEDED', idempotencyKey: KEY },
      });
      const handled = await saga.onBookingNoShow({
        bookingId: BOOKING, userId: USER, driverId: DRIVER, noShowFee: '1.50', driverEarning: '0.75',
      });
      expect(handled).toBe(true);
      expect(refunds.createRefund).toHaveBeenCalledWith(
        expect.objectContaining({ transactionId: tx.id, amount: 1.5, idempotencyKey: `refund:booking_no_show:${BOOKING}` }),
      );
      expect(earnings.record).toHaveBeenCalledWith(
        expect.objectContaining({ driverId: DRIVER, sourceId: tx.id, type: 'NO_SHOW', grossAmount: 1.5, driverAmount: 0.75 }),
      );
    });

    it('legacy booking without saga payment is left to the caller', async () => {
      expect(await saga.onBookingNoShow({ bookingId: BOOKING, noShowFee: '1' })).toBe(false);
    });
  });
});

describe('EarningsService.recordTripEarning', () => {
  const setup = () => {
    const ledger: any[] = [];
    const prisma: any = {
      feeConfig: { findFirst: jest.fn().mockResolvedValue({ driverPct: new Decimal(0.8) }) },
      driverEarning: { create: jest.fn(async ({ data }) => ledger.push(data)) },
      driverBalance: { upsert: jest.fn() },
    };
    prisma.$transaction = jest.fn(async (fn: (db: any) => unknown) => fn(prisma));
    return { ledger, svc: new EarningsService(prisma, config()) };
  };

  it('card trip: 20% platform fee rounded to cents, driver gets the rest', async () => {
    const { ledger, svc } = setup();
    const split = await svc.recordTripEarning({
      driverId: DRIVER, transactionId: BOOKING, type: 'TRIP', fare: 6.55, currency: 'USD', cash: false,
    });
    expect(split).toEqual({ platformAmount: 1.31, driverAmount: 5.24 });
    expect(ledger).toEqual([
      expect.objectContaining({ type: 'TRIP', grossAmount: 6.55, driverAmount: 5.24, platformAmount: 1.31 }),
    ]);
  });

  it('cash trip: the CASH_COLLECTED row leaves the balance at −commission', async () => {
    const { ledger, svc } = setup();
    await svc.recordTripEarning({
      driverId: DRIVER, transactionId: BOOKING, type: 'TRIP', fare: 2.5, currency: 'USD', cash: true,
    });
    expect(ledger).toHaveLength(2);
    expect(ledger[1]).toMatchObject({
      type: 'CASH_COLLECTED', sourceId: cashCollectedSourceId(BOOKING), driverAmount: -2.5, platformAmount: 0,
    });
    const balance = ledger.reduce((s, r) => s + r.driverAmount, 0);
    expect(Math.round(balance * 100) / 100).toBe(-0.5);
  });
});
