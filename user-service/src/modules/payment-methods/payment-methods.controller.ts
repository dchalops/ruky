import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { Role } from '../../common/roles';
import { PaymentMethodsService } from './payment-methods.service';
import { CreatePaymentMethodDto } from './dto/payment-method.dto';

@ApiTags('PaymentMethods')
@ApiBearerAuth()
@Roles(Role.CLIENT)
@Controller('api/v1/users/me/payment-methods')
export class PaymentMethodsController {
  constructor(private readonly service: PaymentMethodsService) {}

  @Get()
  @ApiOperation({ summary: 'Listar métodos de pago tokenizados' })
  list(@CurrentUser('userId') userId: string) {
    return this.service.list(userId);
  }

  @Post()
  @ApiOperation({ summary: 'Registrar token de método de pago (nunca el PAN)' })
  create(@CurrentUser('userId') userId: string, @Body() dto: CreatePaymentMethodDto) {
    return this.service.create(userId, dto);
  }

  @Patch(':id/default')
  @ApiOperation({ summary: 'Marcar método de pago como predeterminado' })
  setDefault(@CurrentUser('userId') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.setDefault(userId, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Eliminar (soft delete) método de pago' })
  async remove(@CurrentUser('userId') userId: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.service.remove(userId, id);
  }
}
