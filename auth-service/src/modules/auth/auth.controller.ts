import {
  Controller,
  Post,
  Get,
  Body,
  HttpCode,
  HttpStatus,
  Req,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiBearerAuth, ApiHeader } from '@nestjs/swagger';
import { FastifyRequest } from 'fastify';
import { AuthService } from './auth.service';
import { Public } from '../../common/decorators/public.decorator';
import { CurrentUser, JwtPayload } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { RegisterClientDto } from './dto/register-client.dto';
import { RegisterDriverDto } from './dto/register-driver.dto';
import { OtpRequestDto } from './dto/otp-request.dto';
import { OtpVerifyDto } from './dto/otp-verify.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { ResetPasswordRequestDto } from './dto/reset-password-request.dto';
import { ResetPasswordConfirmDto } from './dto/reset-password-confirm.dto';
import { TwoFactorVerifyDto } from './dto/two-factor-verify.dto';

@ApiTags('Auth')
@Controller('api/v1/auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register/client')
  @Public()
  @ApiOperation({ summary: 'Registrar nuevo cliente' })
  async registerClient(@Body() dto: RegisterClientDto) {
    const result = await this.authService.registerClient(dto);
    return {
      user_id: result.userId,
      otp_expires_at: result.otpExpiresAt.toISOString(),
    };
  }

  @Post('register/driver')
  @Public()
  @ApiOperation({ summary: 'Registrar nuevo conductor' })
  async registerDriver(@Body() dto: RegisterDriverDto) {
    const result = await this.authService.registerDriver(dto);
    return {
      user_id: result.userId,
      otp_expires_at: result.otpExpiresAt.toISOString(),
    };
  }

  @Post('otp/request')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Solicitar código OTP por SMS' })
  async requestOtp(@Body() dto: OtpRequestDto) {
    const result = await this.authService.requestOtp(dto.phone, dto.purpose);
    return {
      otp_expires_at: result.otpExpiresAt.toISOString(),
      phone_masked: result.phoneMasked,
    };
  }

  @Post('otp/verify')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verificar código OTP' })
  async verifyOtp(@Body() dto: OtpVerifyDto) {
    const result = await this.authService.verifyOtp(
      dto.phone,
      dto.code,
      dto.purpose,
    );
    return {
      access_token: result.accessToken,
      refresh_token: result.refreshToken,
      expires_in: result.expiresIn,
      user: this.snakeCaseUser(result.user),
    };
  }

  @Post('login')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Iniciar sesión' })
  async login(
    @Body() dto: LoginDto,
    @Req() req: FastifyRequest,
  ) {
    const ip = req.ip;
    const userAgent = req.headers['user-agent'] || '';
    const result = await this.authService.login(dto, ip, userAgent);

    if ('twoFactorRequired' in result) {
      return {
        two_factor_required: true,
        temp_token: result.tempToken,
      };
    }

    return {
      access_token: result.accessToken,
      refresh_token: result.refreshToken,
      expires_in: result.expiresIn,
      user: this.snakeCaseUser(result.user),
    };
  }

  @Post('refresh')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Renovar tokens de sesión' })
  async refresh(@Body() dto: RefreshDto) {
    const result = await this.authService.refresh(dto.refreshToken);
    return {
      access_token: result.accessToken,
      refresh_token: result.refreshToken,
      expires_in: result.expiresIn,
      user: this.snakeCaseUser(result.user),
    };
  }

  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Cerrar sesión' })
  async logout(@CurrentUser() user: JwtPayload): Promise<void> {
    await this.authService.logout(user.jti, user.exp);
  }

  @Post('password/reset/request')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Solicitar restablecimiento de contraseña' })
  async requestPasswordReset(@Body() dto: ResetPasswordRequestDto) {
    await this.authService.requestPasswordReset(dto.email);
    return {
      message:
        'Si el correo está registrado, recibirás instrucciones para restablecer tu contraseña.',
    };
  }

  @Post('password/reset/confirm')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Confirmar nueva contraseña' })
  async confirmPasswordReset(@Body() dto: ResetPasswordConfirmDto) {
    await this.authService.confirmPasswordReset(dto.token, dto.newPassword);
    return {
      message:
        'Contraseña actualizada correctamente. Inicia sesión con tu nueva contraseña.',
    };
  }

  @Post('2fa/enable')
  @ApiBearerAuth()
  @Roles('ADMIN', 'SUPER_ADMIN', 'SUPPORT')
  @ApiOperation({ summary: 'Habilitar 2FA' })
  async enable2FA(@CurrentUser() user: JwtPayload) {
    const result = await this.authService.enable2FA(user.sub);
    return {
      secret: result.secret,
      qr_code: result.qrCode,
      backup_codes: result.backupCodes,
    };
  }

  @Post('2fa/verify')
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verificar código 2FA' })
  @ApiHeader({ name: 'Idempotency-Key', required: false })
  async verify2FA(@Body() dto: TwoFactorVerifyDto) {
    const result = await this.authService.verify2FA(dto.totp, dto.tempToken);
    return {
      access_token: result.accessToken,
      refresh_token: result.refreshToken,
      expires_in: result.expiresIn,
      user: this.snakeCaseUser(result.user),
    };
  }

  @Get('me')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Obtener perfil del usuario autenticado' })
  async getMe(@CurrentUser() user: JwtPayload) {
    const profile = await this.authService.getProfile(user.sub);
    return this.snakeCaseUser(profile);
  }

  private snakeCaseUser(user: {
    id: string;
    phone: string;
    email: string | null;
    firstName: string;
    lastName: string;
    role: string;
    status: string;
    avatarUrl: string | null;
    language: string;
    createdAt: Date;
    updatedAt?: Date;
  }) {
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
      ...(user.updatedAt
        ? { updated_at: user.updatedAt.toISOString() }
        : {}),
    };
  }
}
