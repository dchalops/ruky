import {
  Injectable,
  Logger,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { CreateBlockDto } from './dto/block.dto';

@Injectable()
export class BlocksService {
  private readonly logger = new Logger(BlocksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitmq: RabbitMQService,
  ) {}

  async create(dto: CreateBlockDto) {
    // Check for existing block
    const existing = await this.prisma.userBlock.findUnique({
      where: {
        blockerId_blockedId: {
          blockerId: dto.blockerId,
          blockedId: dto.blockedId,
        },
      },
    });
    if (existing) {
      throw new ConflictException('Block already exists');
    }

    const block = await this.prisma.userBlock.create({
      data: {
        blockerId: dto.blockerId,
        blockedId: dto.blockedId,
        reason: dto.reason,
      },
    });

    // Emit event for matching-service to exclude this pair
    await this.rabbitmq.publish('user.blocked', {
      blockId: block.id,
      blockerId: dto.blockerId,
      blockedId: dto.blockedId,
    });

    this.logger.log(
      `User ${dto.blockerId} blocked ${dto.blockedId}`,
    );

    return block;
  }

  async remove(blockId: string) {
    const block = await this.prisma.userBlock.findUnique({
      where: { id: blockId },
    });
    if (!block) throw new NotFoundException('Block not found');

    await this.prisma.userBlock.delete({ where: { id: blockId } });

    await this.rabbitmq.publish('user.unblocked', {
      blockerId: block.blockerId,
      blockedId: block.blockedId,
    });

    return { deleted: true };
  }

  async getBlocksForUser(userId: string) {
    return this.prisma.userBlock.findMany({
      where: { OR: [{ blockerId: userId }, { blockedId: userId }] },
      orderBy: { createdAt: 'desc' },
    });
  }

  async isBlocked(userId1: string, userId2: string): Promise<boolean> {
    const count = await this.prisma.userBlock.count({
      where: {
        OR: [
          { blockerId: userId1, blockedId: userId2 },
          { blockerId: userId2, blockedId: userId1 },
        ],
      },
    });
    return count > 0;
  }
}
