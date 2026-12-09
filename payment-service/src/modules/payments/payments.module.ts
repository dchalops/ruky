import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { paymentGatewayProvider } from '../../infrastructure/gateways/gateway.provider';
import { EarningsModule } from '../earnings/earnings.module';
import { PaymentsService } from './payments.service';
import { PaymentsController } from './payments.controller';
import { PaymentMethodsService } from './payment-methods.service';
import { InvoicesService } from './invoices.service';
import { InvoicesController, PaymentMethodsController } from './payment-methods.controller';
import { BankTransferSettingsService } from './bank-transfer-settings.service';
import { TransferReceiptsService } from './transfer-receipts.service';
import { TransferReceiptsController } from './transfer-receipts.controller';
import { SystemParamsService } from './system-params.service';
import { WalletService } from './wallet.service';
import { WalletController } from './wallet.controller';

@Module({
  imports: [ConfigModule, EarningsModule],
  controllers: [
    PaymentMethodsController,
    InvoicesController,
    PaymentsController,
    TransferReceiptsController,
    WalletController,
  ],
  providers: [
    PrismaService,
    PaymentsService,
    PaymentMethodsService,
    InvoicesService,
    BankTransferSettingsService,
    TransferReceiptsService,
    SystemParamsService,
    WalletService,
    paymentGatewayProvider,
  ],
  exports: [
    PaymentsService,
    PaymentMethodsService,
    TransferReceiptsService,
    SystemParamsService,
    WalletService,
  ],
})
export class PaymentsModule {}
