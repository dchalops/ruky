import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  Inject,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  IPaymentGateway,
  PAYMENT_GATEWAY,
} from '../../infrastructure/gateways/payment-gateway.interface';
import { CreatePayoutBatchDto } from './dto/payout.dto';
import { Decimal } from '@prisma/client/runtime/library';
import { EarningsService, round2 } from '../earnings/earnings.service';

/** Shape consumed by the driver app (ruky_driver earnings feature). */
export interface DriverPayoutView {
  id: string;
  amount: number;
  currency: string;
  /** REQUESTED | PROCESSING | COMPLETED | REJECTED */
  status: string;
  source: string;
  requestedAt: string;
  processedAt: string | null;
  bankAccount: string | null;
}

const DRIVER_STATUS: Record<string, string> = {
  REQUESTED: 'REQUESTED',
  PENDING: 'PROCESSING',
  PROCESSING: 'PROCESSING',
  SUCCEEDED: 'COMPLETED',
  FAILED: 'REJECTED',
};

@Injectable()
export class PayoutsService {
  private readonly logger = new Logger(PayoutsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly earnings: EarningsService,
    private readonly config: ConfigService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: IPaymentGateway,
  ) {}

  async createBatch(dto: CreatePayoutBatchDto, createdBy: string) {
    const minimumBalance = dto.minimumBalance ?? 5;

    // Move matured earnings to "available" before selecting drivers.
    await this.earnings.settle();

    // Find eligible drivers
    const where: Record<string, unknown> = {
      available: { gte: minimumBalance },
    };
    if (dto.driverIds?.length) {
      where.driverId = { in: dto.driverIds };
    }

    const eligibleDrivers = await this.prisma.driverBalance.findMany({
      where,
    });

    // Driver-requested payouts (amount already held) waiting for a batch.
    const requested = await this.prisma.payout.findMany({
      where: {
        batchId: null,
        status: 'REQUESTED',
        ...(dto.driverIds?.length ? { driverId: { in: dto.driverIds } } : {}),
      },
    });

    if (eligibleDrivers.length === 0 && requested.length === 0) {
      throw new NotFoundException('No eligible drivers for payout');
    }

    const totalAmount = [
      ...eligibleDrivers.map((d) => d.available),
      ...requested.map((p) => p.amount),
    ].reduce((sum, a) => sum.add(a), new Decimal(0));
    const driverCount = new Set([
      ...eligibleDrivers.map((d) => d.driverId),
      ...requested.map((p) => p.driverId),
    ]).size;

    // Create batch
    const batch = await this.prisma.payoutBatch.create({
      data: {
        status: 'PENDING',
        totalAmount,
        totalDrivers: driverCount,
        createdBy,
      },
    });

    // Create individual payouts
    for (const driver of eligibleDrivers) {
      await this.prisma.payout.create({
        data: {
          batchId: batch.id,
          driverId: driver.driverId,
          amount: driver.available,
          currency: driver.currency,
          gateway: 'STRIPE',
          status: 'PENDING',
          source: 'BATCH',
        },
      });
    }
    if (requested.length > 0) {
      await this.prisma.payout.updateMany({
        where: { id: { in: requested.map((p) => p.id) }, batchId: null, status: 'REQUESTED' },
        data: { batchId: batch.id, status: 'PENDING' },
      });
    }

    this.logger.log(
      `Payout batch ${batch.id} created: ${driverCount} drivers (${requested.length} requested), $${totalAmount.toFixed(4)}`,
    );

    return batch;
  }

  async processBatch(batchId: string) {
    const batch = await this.prisma.payoutBatch.findUnique({
      where: { id: batchId },
      include: { payouts: true },
    });

    if (!batch) throw new NotFoundException('Batch not found');

    await this.prisma.payoutBatch.update({
      where: { id: batchId },
      data: { status: 'PROCESSING' },
    });

    let succeeded = 0;
    let failed = 0;

    for (const payout of batch.payouts) {
      if (payout.status === 'SUCCEEDED') {
        succeeded++;
        continue; // re-processing a batch must not pay twice
      }
      // Driver-requested payouts already had their amount held from "available".
      const held = payout.source === 'DRIVER_REQUEST';
      try {
        const result = await this.gateway.payout({
          amount: Number(payout.amount),
          currency: payout.currency,
          destination: payout.driverId,
          description: `Ruky payout batch ${batchId}`,
          idempotencyKey: `payout:${payout.id}`,
        });

        await this.prisma.payout.update({
          where: { id: payout.id },
          data: {
            gatewayRef: result.gatewayRef || null,
            status: result.status,
            processedAt: new Date(),
          },
        });

        if (result.status === 'SUCCEEDED') {
          if (!held) {
            await this.prisma.driverBalance.update({
              where: { driverId: payout.driverId },
              data: { available: { decrement: Number(payout.amount) } },
            });
          }
          succeeded++;
        } else {
          if (held) await this.releaseHold(payout.driverId, Number(payout.amount));
          failed++;
        }
      } catch (error) {
        this.logger.error(
          `Payout ${payout.id} failed for driver ${payout.driverId}`,
          error,
        );
        await this.prisma.payout.update({
          where: { id: payout.id },
          data: { status: 'FAILED', processedAt: new Date() },
        });
        if (held) await this.releaseHold(payout.driverId, Number(payout.amount));
        failed++;
      }
    }

    const finalStatus = failed === 0 ? 'COMPLETED' : 'FAILED';
    const updatedBatch = await this.prisma.payoutBatch.update({
      where: { id: batchId },
      data: { status: finalStatus, processedAt: new Date() },
    });

    // Outbox event
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'PAYOUT',
        aggregateId: batchId,
        eventType: `payout.batch_${finalStatus.toLowerCase()}`,
        payload: {
          batchId,
          succeeded,
          failed,
          totalDrivers: batch.payouts.length,
        },
      },
    });

    this.logger.log(
      `Batch ${batchId} processed: ${succeeded} succeeded, ${failed} failed`,
    );

    return updatedBatch;
  }

  async getBatch(batchId: string) {
    const batch = await this.prisma.payoutBatch.findUnique({
      where: { id: batchId },
      include: { payouts: true },
    });
    if (!batch) throw new NotFoundException('Batch not found');
    return batch;
  }

  async getDriverPayouts(driverId: string) {
    return this.prisma.payout.findMany({
      where: { driverId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  // ── Driver self-service (/api/v1/drivers/me/payouts) ────────────────

  async listForDriver(driverId: string): Promise<DriverPayoutView[]> {
    const rows = await this.getDriverPayouts(driverId);
    return rows.map(toDriverView);
  }

  /**
   * Driver asks to withdraw `amount` from the available balance. The amount is
   * held immediately (available -= amount) and paid in the next admin batch;
   * a failed payout releases the hold.
   */
  async requestPayout(driverId: string, amount: number): Promise<DriverPayoutView> {
    const minimum = Number(this.config.get('MIN_PAYOUT_AMOUNT') ?? 5);
    const value = round2(amount);
    if (value < minimum) {
      throw new BadRequestException({
        type: 'PAYOUT_BELOW_MINIMUM',
        message: `El monto mínimo de retiro es $${minimum.toFixed(2)}`,
      });
    }

    await this.earnings.settle(driverId);

    const payout = await this.prisma.$transaction(async (tx) => {
      const held = await tx.driverBalance.updateMany({
        where: { driverId, available: { gte: value } },
        data: { available: { decrement: value } },
      });
      if (held.count === 0) {
        const balance = await tx.driverBalance.findUnique({ where: { driverId } });
        throw new ConflictException({
          type: 'INSUFFICIENT_BALANCE',
          message: `Saldo disponible insuficiente ($${Number(balance?.available ?? 0).toFixed(2)})`,
        });
      }
      const created = await tx.payout.create({
        data: {
          driverId,
          amount: value,
          currency: 'USD',
          gateway: 'STRIPE',
          status: 'REQUESTED',
          source: 'DRIVER_REQUEST',
        },
      });
      await tx.outboxEvent.create({
        data: {
          aggregateType: 'PAYOUT',
          aggregateId: created.id,
          eventType: 'payout.requested',
          payload: { payoutId: created.id, driverId, amount: value, currency: 'USD' },
        },
      });
      return created;
    });

    this.logger.log(`Driver ${driverId} requested payout ${payout.id} for $${value.toFixed(2)}`);
    return toDriverView(payout);
  }

  private async releaseHold(driverId: string, amount: number): Promise<void> {
    await this.prisma.driverBalance.update({
      where: { driverId },
      data: { available: { increment: amount } },
    });
  }
}

function toDriverView(p: {
  id: string;
  amount: Decimal;
  currency: string;
  status: string;
  source: string;
  createdAt: Date;
  processedAt: Date | null;
}): DriverPayoutView {
  return {
    id: p.id,
    amount: Number(p.amount),
    currency: p.currency,
    status: DRIVER_STATUS[p.status] ?? p.status,
    source: p.source,
    requestedAt: p.createdAt.toISOString(),
    processedAt: p.processedAt ? p.processedAt.toISOString() : null,
    bankAccount: null,
  };
}
