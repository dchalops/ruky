import { Controller, Get } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { WalletService } from './wallet.service';

/** Passenger wallet ("saldo a favor"). */
@Controller('api/v1/payments/wallet')
export class WalletController {
  constructor(private readonly wallet: WalletService) {}

  /** {balance, currency, rules {cancelCreditMinHours, creditValidDays}, credits[], movements[]} */
  @Get('me')
  me(@CurrentUser('userId') userId: string) {
    return this.wallet.summary(userId);
  }
}
