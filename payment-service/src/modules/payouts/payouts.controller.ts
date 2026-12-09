import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
} from '@nestjs/common';
import { PayoutsService } from './payouts.service';
import { CreatePayoutBatchDto } from './dto/payout.dto';
import { Roles } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AuthUser, assertSelfOrStaff } from '../../common/auth/access';

@Controller('api/v1/payouts')
export class PayoutsController {
  constructor(private readonly payoutsService: PayoutsService) {}

  @Post('batches')
  @Roles('ADMIN', 'SUPER_ADMIN')
  @HttpCode(HttpStatus.CREATED)
  async createBatch(
    @Body() dto: CreatePayoutBatchDto,
    @CurrentUser('userId') userId: string,
  ) {
    return this.payoutsService.createBatch(dto, userId);
  }

  @Post('batches/:id/process')
  @Roles('ADMIN', 'SUPER_ADMIN')
  @HttpCode(HttpStatus.OK)
  async processBatch(@Param('id') id: string) {
    return this.payoutsService.processBatch(id);
  }

  @Get('batches/:id')
  @Roles('ADMIN', 'SUPER_ADMIN')
  async getBatch(@Param('id') id: string) {
    return this.payoutsService.getBatch(id);
  }

  /** Staff/services, or the driver themself. */
  @Get('drivers/:driverId')
  async getDriverPayouts(
    @Param('driverId', ParseUUIDPipe) driverId: string,
    @CurrentUser() user: AuthUser,
  ) {
    assertSelfOrStaff(user, driverId);
    return this.payoutsService.getDriverPayouts(driverId);
  }
}
