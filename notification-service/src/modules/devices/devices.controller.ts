import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { InternalApiKeyGuard } from '../../common/guards/internal-api-key.guard';
import { DeviceTokensService } from './device-tokens.service';
import {
  InternalRegisterDeviceTokenDto,
  InternalUnregisterDeviceTokenDto,
  RegisterDeviceTokenDto,
} from './dto/device-token.dto';

/** Apps register their FCM token directly (Kong already routes /api/v1/notifications/*). */
@Controller('api/v1/notifications/me/devices')
export class DevicesController {
  constructor(private readonly deviceTokens: DeviceTokensService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async register(@CurrentUser() user: AuthUser, @Body() dto: RegisterDeviceTokenDto) {
    return this.deviceTokens.register({
      userId: user.userId,
      token: dto.token,
      platform: dto.platform,
      app: dto.app ?? (user.role === 'DRIVER' ? 'DRIVER' : 'PASSENGER'),
    });
  }

  @Delete(':token')
  @HttpCode(HttpStatus.NO_CONTENT)
  async unregister(@CurrentUser('userId') userId: string, @Param('token') token: string) {
    await this.deviceTokens.unregister(token, userId);
  }
}

/**
 * Service-to-service sync for user-service (`POST /users/me/fcm-token`,
 * `POST /drivers/me/fcm-token`) — forward the token here.
 */
@Public()
@UseGuards(InternalApiKeyGuard)
@Controller('internal/device-tokens')
export class InternalDevicesController {
  constructor(private readonly deviceTokens: DeviceTokensService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  async register(@Body() dto: InternalRegisterDeviceTokenDto) {
    return this.deviceTokens.register(dto);
  }

  @Post('unregister')
  @HttpCode(HttpStatus.OK)
  async unregister(@Body() dto: InternalUnregisterDeviceTokenDto) {
    const removed = await this.deviceTokens.unregister(dto.token, dto.userId);
    return { removed };
  }
}
