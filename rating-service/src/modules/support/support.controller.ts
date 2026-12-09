import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AuthUser, SupportService } from './support.service';
import {
  AddSupportMessageDto,
  CreateSupportTicketDto,
  ListMyTicketsQueryDto,
  ListTicketsQueryDto,
  STAFF_ROLES,
  UpdateSupportTicketDto,
} from './dto/support.dto';

// ─── Users (any authenticated role) ─────────────────────────────

@Controller('api/v1/support/tickets')
export class SupportUserController {
  constructor(private readonly supportService: SupportService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() user: AuthUser,
    @Body() dto: CreateSupportTicketDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.supportService.createTicket(user, dto, authorization);
  }

  @Get()
  async listMine(
    @CurrentUser('userId') userId: string,
    @Query() query: ListMyTicketsQueryDto,
  ) {
    return this.supportService.listMyTickets(userId, query);
  }

  @Get(':id')
  async getMine(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.supportService.getMyTicket(userId, id);
  }

  @Get(':id/messages')
  async listMyMessages(
    @CurrentUser('userId') userId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.supportService.listMyMessages(userId, id);
  }

  @Post(':id/messages')
  @HttpCode(HttpStatus.CREATED)
  async addMessage(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddSupportMessageDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.supportService.addUserMessage(user, id, dto, authorization);
  }
}

// ─── Staff (ADMIN, SUPER_ADMIN, SUPPORT) ────────────────────────

@Controller('api/v1/admin/support/tickets')
@Roles(...STAFF_ROLES)
export class SupportAdminController {
  constructor(private readonly supportService: SupportService) {}

  @Get()
  async list(@CurrentUser() staff: AuthUser, @Query() query: ListTicketsQueryDto) {
    return this.supportService.listTickets(staff, query);
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return this.supportService.getTicket(id);
  }

  @Get(':id/messages')
  async listMessages(@Param('id', ParseUUIDPipe) id: string) {
    return this.supportService.listMessages(id);
  }

  @Post(':id/messages')
  @HttpCode(HttpStatus.CREATED)
  async addMessage(
    @CurrentUser() staff: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddSupportMessageDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.supportService.addStaffMessage(staff, id, dto, authorization);
  }

  @Patch(':id')
  async update(
    @CurrentUser() staff: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSupportTicketDto,
  ) {
    return this.supportService.updateTicket(staff, id, dto);
  }
}
