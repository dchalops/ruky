import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Put,
  Param,
  Query,
  HttpCode,
  HttpStatus,
  UseGuards,
} from '@nestjs/common';
import { NotificationsService } from './notifications.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { InternalApiKeyGuard } from '../../common/guards/internal-api-key.guard';
import {
  GetNotificationsQuery,
  InboxQuery,
  InternalSendNotificationDto,
  MarkReadParams,
  UpdatePreferenceDto,
  UpdatePreferencesDto,
} from './dto/notification.dto';

@Controller('api/v1/notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  /** Legacy listing ({items, nextCursor, total}); apps use GET /me. */
  @Get()
  async getNotifications(
    @CurrentUser('userId') userId: string,
    @Query() query: GetNotificationsQuery,
  ) {
    return this.notificationsService.getUserNotifications(userId, {
      channel: query.channel,
      unreadOnly: query.unreadOnly === 'true',
      limit: query.limit ?? 20,
      cursor: query.cursor,
    });
  }

  /** Inbox: {data: Notification[], nextCursor, hasMore, total, unreadCount}. */
  @Get('me')
  async getMyNotifications(
    @CurrentUser('userId') userId: string,
    @Query() query: InboxQuery,
  ) {
    return this.notificationsService.listInbox(userId, {
      channel: query.channel,
      unreadOnly: query.unreadOnly === 'true',
      limit: query.limit ?? 20,
      cursor: query.cursor,
    });
  }

  @Get('me/unread-count')
  async getUnreadCount(@CurrentUser('userId') userId: string) {
    return { count: await this.notificationsService.countUnread(userId) };
  }

  @Patch('me/read-all')
  @HttpCode(HttpStatus.OK)
  async markAllAsRead(@CurrentUser('userId') userId: string) {
    return { updated: await this.notificationsService.markAllAsRead(userId) };
  }

  @Get('me/preferences')
  async getPreferences(@CurrentUser('userId') userId: string) {
    return { data: await this.notificationsService.getPreferences(userId) };
  }

  /** Single toggle: {category, channel, enabled}. */
  @Patch('me/preferences')
  async updatePreference(
    @CurrentUser('userId') userId: string,
    @Body() dto: UpdatePreferenceDto,
  ) {
    return {
      data: await this.notificationsService.updatePreferences(userId, [dto]),
    };
  }

  /** Bulk: {preferences: [{category, channel, enabled}]}. */
  @Put('me/preferences')
  async replacePreferences(
    @CurrentUser('userId') userId: string,
    @Body() dto: UpdatePreferencesDto,
  ) {
    return {
      data: await this.notificationsService.updatePreferences(
        userId,
        dto.preferences,
      ),
    };
  }

  @Patch(':id/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  async markAsRead(
    @CurrentUser('userId') userId: string,
    @Param() params: MarkReadParams,
  ) {
    await this.notificationsService.markAsRead(params.id, userId);
  }
}

/**
 * Service-to-service send (rating-service uses POST /internal/notifications/send).
 * Not routed by Kong; protected by INTERNAL_API_KEY when configured.
 */
@Public()
@UseGuards(InternalApiKeyGuard)
@Controller('internal/notifications')
export class InternalNotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Post('send')
  @HttpCode(HttpStatus.ACCEPTED)
  async send(@Body() dto: InternalSendNotificationDto) {
    await this.notificationsService.send({
      userId: dto.userId,
      templateKey: dto.templateKey,
      variables: dto.variables ?? {},
      channels: dto.channels,
      data: dto.data,
      idempotencyKey: dto.idempotencyKey,
      phone: dto.phone,
      email: dto.email,
    });
    return { accepted: true };
  }
}
