import { Body, Controller, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { FastifyRequest } from 'fastify';
import { User } from '@prisma/client';
import { Public } from '../../common/decorators/public.decorator';
import { FaceAuthService } from './face-auth.service';
import { FaceChallengeDto, FaceVerifyDto } from './dto/face.dto';

@ApiTags('Auth')
@Controller('api/v1/auth/face')
export class FaceController {
  constructor(private readonly face: FaceAuthService) {}

  @Post('challenge')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Iniciar verificación facial (reemplaza al OTP por SMS)' })
  async challenge(@Body() dto: FaceChallengeDto, @Req() req: FastifyRequest) {
    const result = await this.face.challenge(dto.phone, req.ip);
    return {
      challenge_id: result.challengeId,
      expires_at: result.expiresAt.toISOString(),
      account_exists: result.accountExists,
      face_enrolled: result.faceEnrolled,
      is_driver: result.isDriver,
    };
  }

  @Post('verify')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verificar el rostro e iniciar sesión (registra el rostro si la cuenta aún no tiene uno)' })
  async verify(@Body() dto: FaceVerifyDto, @Req() req: FastifyRequest) {
    const result = await this.face.verify(dto, req.ip, req.headers['user-agent'] || '');
    return {
      access_token: result.accessToken,
      refresh_token: result.refreshToken,
      expires_in: result.expiresIn,
      face_enrolled: result.enrolled,
      is_new_user: result.isNewUser,
      became_driver: result.becameDriver,
      user: toSnakeUser(result.user),
    };
  }
}

function toSnakeUser(user: User) {
  return {
    id: user.id,
    phone: user.phone,
    email: user.email,
    first_name: user.firstName,
    last_name: user.lastName,
    role: user.role,
    status: user.status,
    avatar_url: user.avatarUrl,
    language: user.language,
    created_at: user.createdAt.toISOString(),
    updated_at: user.updatedAt.toISOString(),
  };
}
