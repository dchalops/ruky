import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { RefundsService } from './refunds.service';
import { CreateRefundDto } from './dto/refund.dto';
import { Roles } from '../../common/decorators/roles.decorator';

@Controller('api/v1/refunds')
export class RefundsController {
  constructor(private readonly refundsService: RefundsService) {}

  @Post()
  @Roles('ADMIN', 'SUPER_ADMIN')
  @HttpCode(HttpStatus.CREATED)
  async createRefund(@Body() dto: CreateRefundDto) {
    return this.refundsService.createRefund(dto);
  }

  @Get(':id')
  @Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT')
  async getRefund(@Param('id') id: string) {
    return this.refundsService.getRefund(id);
  }
}
