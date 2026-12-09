import {
  Controller,
  Post,
  Delete,
  Get,
  Param,
  Body,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { BlocksService } from './blocks.service';
import { CreateBlockDto } from './dto/block.dto';
import { Roles, ADMIN_ROLES } from '../../common/decorators/roles.decorator';

@Controller('admin/blocks')
@Roles(...ADMIN_ROLES)
export class BlocksController {
  constructor(private readonly blocksService: BlocksService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Body() dto: CreateBlockDto) {
    return this.blocksService.create(dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  async remove(@Param('id') id: string) {
    return this.blocksService.remove(id);
  }

  @Get('users/:userId')
  async getBlocksForUser(@Param('userId') userId: string) {
    return this.blocksService.getBlocksForUser(userId);
  }
}
