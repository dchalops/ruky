import {
  Controller,
  Post,
  Get,
  Param,
  Query,
  Body,
  HttpCode,
  HttpStatus,
  Headers,
} from '@nestjs/common';
import { RatingsService } from './ratings.service';
import { CreateRatingDto } from './dto/rating.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@Controller('api/v1/ratings')
export class RatingsController {
  constructor(private readonly ratingsService: RatingsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateRatingDto,
    @Headers('authorization') authorization?: string,
  ) {
    return this.ratingsService.create(userId, dto, authorization);
  }

  @Get('users/:userId')
  async getRatingsForUser(
    @Param('userId') userId: string,
    @Query('role') role?: string,
  ) {
    return this.ratingsService.getRatingsForUser(userId, role);
  }

  @Get('bookings/:bookingId')
  async getRatingsForBooking(@Param('bookingId') bookingId: string) {
    return this.ratingsService.getRatingsForBooking(bookingId);
  }
}
