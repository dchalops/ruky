import {
  Injectable,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UserRole, UserStatus, OtpPurpose } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { v4 as uuidv4 } from 'uuid';
import { createHash } from 'crypto';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { OtpService } from '../otp/otp.service';
import { TokensService } from '../tokens/tokens.service';
import { TwoFactorService, TwoFactorSetup } from '../two-factor/two-factor.service';
import { RegisterClientDto } from './dto/register-client.dto';
import { RegisterDriverDto } from './dto/register-driver.dto';
import { LoginDto } from './dto/login.dto';

interface UserProfile {
  id: string;
  phone: string;
  email: string | null;
  firstName: string;
  lastName: string;
  role: UserRole;
  status: UserStatus;
  avatarUrl: string | null;
  language: string;
  createdAt: Date;
  updatedAt: Date;
}

interface AuthResponse {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: UserProfile;
}

interface TwoFactorRequiredResponse {
  twoFactorRequired: true;
  tempToken: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly bcryptRounds: number;
  private readonly loginRateLimitMax: number;
  private readonly loginRateLimitWindow: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly rabbitmq: RabbitMQService,
    private readonly otpService: OtpService,
    private readonly tokensService: TokensService,
    private readonly twoFactorService: TwoFactorService,
    private readonly config: ConfigService,
  ) {
    this.bcryptRounds = this.config.getOrThrow<number>('BCRYPT_ROUNDS');
    this.loginRateLimitMax = this.config.getOrThrow<number>('LOGIN_RATE_LIMIT_MAX');
    this.loginRateLimitWindow = this.config.getOrThrow<number>('LOGIN_RATE_LIMIT_WINDOW_SECONDS');
  }

  async registerClient(
    dto: RegisterClientDto,
  ): Promise<{ userId: string; otpExpiresAt: Date }> {
    await this.ensurePhoneNotExists(dto.phone);
    if (dto.email) {
      await this.ensureEmailNotExists(dto.email);
    }

    const user = await this.prisma.user.create({
      data: {
        phone: dto.phone,
        email: dto.email || null,
        firstName: dto.firstName,
        lastName: dto.lastName,
        role: UserRole.CLIENT,
        status: UserStatus.PENDING_VERIFICATION,
      },
    });

    const { expiresAt } = await this.otpService.generate(
      user.id,
      user.phone,
      OtpPurpose.REGISTRATION,
    );

    await this.rabbitmq.publish('user.registered', {
      userId: user.id,
      role: user.role,
      phone: user.phone,
      registeredAt: new Date().toISOString(),
    });

    return { userId: user.id, otpExpiresAt: expiresAt };
  }

  async registerDriver(
    dto: RegisterDriverDto,
  ): Promise<{ userId: string; otpExpiresAt: Date }> {
    await this.ensurePhoneNotExists(dto.phone);
    if (dto.email) {
      await this.ensureEmailNotExists(dto.email);
    }

    const user = await this.prisma.user.create({
      data: {
        phone: dto.phone,
        email: dto.email || null,
        firstName: dto.firstName,
        lastName: dto.lastName,
        role: UserRole.DRIVER,
        status: UserStatus.PENDING_VERIFICATION,
      },
    });

    const { expiresAt } = await this.otpService.generate(
      user.id,
      user.phone,
      OtpPurpose.REGISTRATION,
    );

    await this.rabbitmq.publish('user.registered', {
      userId: user.id,
      role: user.role,
      phone: user.phone,
      registeredAt: new Date().toISOString(),
    });

    return { userId: user.id, otpExpiresAt: expiresAt };
  }

  /** Purpose used when the client doesn't send one (both apps are phone-first). */
  private inferOtpPurpose(status: UserStatus): OtpPurpose {
    return status === UserStatus.PENDING_VERIFICATION ? OtpPurpose.REGISTRATION : OtpPurpose.LOGIN;
  }

  async requestOtp(
    phone: string,
    purpose?: OtpPurpose,
  ): Promise<{ otpExpiresAt: Date; phoneMasked: string }> {
    let user = await this.prisma.user.findUnique({ where: { phone } });

    if (!user) {
      // Phone-first sign-up (passenger app): an explicit REGISTRATION request for
      // an unknown phone creates a pending CLIENT account; the name is filled in
      // later from the app's "complete profile" step (user-service →
      // user.profile_updated). Drivers never self-register through OTP.
      if (purpose !== OtpPurpose.REGISTRATION) {
        throw new HttpException(
          {
            type: 'PHONE_NOT_FOUND',
            title: 'Teléfono no registrado',
            status: 404,
            detail: `No existe una cuenta con el teléfono ${phone}`,
            instance: '/api/v1/auth/otp/request',
          },
          HttpStatus.NOT_FOUND,
        );
      }

      user = await this.prisma.user.create({
        data: {
          phone,
          firstName: '',
          lastName: '',
          role: UserRole.CLIENT,
          status: UserStatus.PENDING_VERIFICATION,
        },
      });

      await this.rabbitmq.publish('user.registered', {
        userId: user.id,
        role: user.role,
        phone: user.phone,
        registeredAt: new Date().toISOString(),
      });
    }

    this.ensureNotSuspended(user.status);
    const effective = purpose ?? this.inferOtpPurpose(user.status);
    const result = await this.otpService.generate(user.id, phone, effective);
    return { otpExpiresAt: result.expiresAt, phoneMasked: result.phoneMasked };
  }

  async verifyOtp(
    phone: string,
    code: string,
    requestedPurpose?: OtpPurpose,
  ): Promise<AuthResponse> {
    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (!user) {
      throw new HttpException(
        {
          type: 'PHONE_NOT_FOUND',
          title: 'Teléfono no registrado',
          status: 404,
          detail: `No existe una cuenta con el teléfono ${phone}`,
          instance: '/api/v1/auth/otp/verify',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    this.ensureNotSuspended(user.status);
    const purpose = requestedPurpose ?? this.inferOtpPurpose(user.status);
    await this.otpService.verify(user.id, code, purpose);

    if (
      purpose === OtpPurpose.REGISTRATION &&
      user.status === UserStatus.PENDING_VERIFICATION
    ) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { status: UserStatus.ACTIVE },
      });

      await this.rabbitmq.publish('user.verified', {
        userId: user.id,
        verifiedAt: new Date().toISOString(),
      });
    }

    const tokens = await this.tokensService.emitTokenPair(user.id, user.role);

    return {
      ...tokens,
      user: this.toProfile(
        purpose === OtpPurpose.REGISTRATION
          ? { ...user, status: UserStatus.ACTIVE }
          : user,
      ),
    };
  }

  async login(
    dto: LoginDto,
    ip: string,
    userAgent: string,
  ): Promise<AuthResponse | TwoFactorRequiredResponse> {
    await this.checkLoginRateLimit(ip);

    if (dto.phone && dto.code) {
      return this.loginWithOtp(dto.phone, dto.code, ip, userAgent);
    }

    if (dto.email && dto.password) {
      return this.loginWithPassword(dto.email, dto.password, ip, userAgent);
    }

    throw new HttpException(
      {
        type: 'INVALID_CREDENTIALS',
        title: 'Credenciales inválidas',
        status: 401,
        detail: 'Proporciona phone+code o email+password.',
        instance: '/api/v1/auth/login',
      },
      HttpStatus.UNAUTHORIZED,
    );
  }

  async refresh(
    rawRefreshToken: string,
  ): Promise<AuthResponse> {
    const result = await this.tokensService.rotateRefreshToken(rawRefreshToken);
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: result.userId },
    });

    return {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      expiresIn: result.expiresIn,
      user: this.toProfile(user),
    };
  }

  async logout(jti: string, exp: number): Promise<void> {
    await this.tokensService.blacklistAccessToken(jti, exp);
  }

  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !['ADMIN', 'SUPER_ADMIN', 'SUPPORT'].includes(user.role)) {
      return; // silently ignore to not reveal existence
    }

    const rawToken = uuidv4();
    const tokenHash = createHash('sha256').update(rawToken).digest('hex');
    const expiresAt = new Date(Date.now() + 3600_000);

    await this.prisma.passwordResetToken.create({
      data: { email, tokenHash, expiresAt },
    });

    this.logger.log(`Password reset token created for ${email}: ${rawToken}`);
  }

  async confirmPasswordReset(token: string, newPassword: string): Promise<void> {
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const resetToken = await this.prisma.passwordResetToken.findUnique({
      where: { tokenHash },
    });

    if (!resetToken || resetToken.used || resetToken.expiresAt < new Date()) {
      throw new HttpException(
        {
          type: 'RESET_TOKEN_EXPIRED',
          title: 'Token expirado',
          status: 401,
          detail: 'El enlace de restablecimiento ha expirado. Solicita uno nuevo.',
          instance: '/api/v1/auth/password/reset/confirm',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    const passwordHash = await bcrypt.hash(newPassword, this.bcryptRounds);

    await this.prisma.$transaction([
      this.prisma.passwordResetToken.update({
        where: { id: resetToken.id },
        data: { used: true },
      }),
      this.prisma.user.update({
        where: { email: resetToken.email },
        data: { passwordHash },
      }),
    ]);

    const user = await this.prisma.user.findUnique({
      where: { email: resetToken.email },
    });
    if (user) {
      await this.tokensService.revokeAllForUser(user.id);
      await this.rabbitmq.publish('user.password_changed', {
        userId: user.id,
        at: new Date().toISOString(),
      });
    }
  }

  async enable2FA(userId: string): Promise<TwoFactorSetup> {
    const result = await this.twoFactorService.enable(userId);
    return result;
  }

  async verify2FA(
    totp: string,
    tempToken?: string,
  ): Promise<AuthResponse> {
    if (!tempToken) {
      throw new HttpException(
        {
          type: 'TEMP_TOKEN_REQUIRED',
          title: 'Token temporal requerido',
          status: 400,
          detail: 'Proporciona el temp_token obtenido en el login.',
          instance: '/api/v1/auth/2fa/verify',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const cached = await this.redis.get(`2fa_temp:${tempToken}`);
    if (!cached) {
      throw new HttpException(
        {
          type: 'TEMP_TOKEN_EXPIRED',
          title: 'Token temporal expirado',
          status: 401,
          detail: 'El token temporal ha expirado. Inicia sesión nuevamente.',
          instance: '/api/v1/auth/2fa/verify',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    const { userId } = JSON.parse(cached) as { userId: string };
    await this.twoFactorService.verify(userId, totp);
    await this.redis.del(`2fa_temp:${tempToken}`);

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
    });

    const tokens = await this.tokensService.emitTokenPair(user.id, user.role);

    await this.rabbitmq.publish('user.2fa_enabled', {
      userId: user.id,
      at: new Date().toISOString(),
    });

    return { ...tokens, user: this.toProfile(user) };
  }

  async getProfile(userId: string): Promise<UserProfile> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });
    if (!user) {
      throw new HttpException(
        {
          type: 'USER_NOT_FOUND',
          title: 'Usuario no encontrado',
          status: 404,
          detail: 'El usuario del token no existe',
          instance: '/api/v1/auth/me',
        },
        HttpStatus.NOT_FOUND,
      );
    }
    return this.toProfile(user);
  }

  private async loginWithOtp(
    phone: string,
    code: string,
    ip: string,
    userAgent: string,
  ): Promise<AuthResponse> {
    const user = await this.prisma.user.findUnique({ where: { phone } });
    if (!user) {
      await this.logAttempt(null, ip, userAgent, false, 'PHONE_NOT_FOUND');
      throw new HttpException(
        {
          type: 'INVALID_CREDENTIALS',
          title: 'Credenciales inválidas',
          status: 401,
          detail: 'El teléfono o código proporcionado no es válido.',
          instance: '/api/v1/auth/login',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    this.ensureNotSuspended(user.status);
    await this.otpService.verify(user.id, code, OtpPurpose.LOGIN);
    await this.logAttempt(user.id, ip, userAgent, true, null);

    const tokens = await this.tokensService.emitTokenPair(user.id, user.role);

    await this.rabbitmq.publish('user.logged_in', {
      userId: user.id,
      ip,
      userAgent,
      at: new Date().toISOString(),
    });

    return { ...tokens, user: this.toProfile(user) };
  }

  private async loginWithPassword(
    email: string,
    password: string,
    ip: string,
    userAgent: string,
  ): Promise<AuthResponse | TwoFactorRequiredResponse> {
    const user = await this.prisma.user.findUnique({ where: { email } });

    if (!user || !user.passwordHash) {
      await this.logAttempt(null, ip, userAgent, false, 'USER_NOT_FOUND');
      throw new HttpException(
        {
          type: 'INVALID_CREDENTIALS',
          title: 'Credenciales inválidas',
          status: 401,
          detail: 'Email o contraseña incorrectos.',
          instance: '/api/v1/auth/login',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    this.ensureNotSuspended(user.status);

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      await this.logAttempt(user.id, ip, userAgent, false, 'INVALID_PASSWORD');
      throw new HttpException(
        {
          type: 'INVALID_CREDENTIALS',
          title: 'Credenciales inválidas',
          status: 401,
          detail: 'Email o contraseña incorrectos.',
          instance: '/api/v1/auth/login',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    const has2FA = await this.twoFactorService.isEnabled(user.id);
    if (has2FA) {
      const tempToken = `2fa_tmp_${uuidv4().replace(/-/g, '').slice(0, 16)}`;
      await this.redis.set(
        `2fa_temp:${tempToken}`,
        JSON.stringify({ userId: user.id }),
        300,
      );
      return { twoFactorRequired: true, tempToken };
    }

    await this.logAttempt(user.id, ip, userAgent, true, null);

    const tokens = await this.tokensService.emitTokenPair(user.id, user.role);

    await this.rabbitmq.publish('user.logged_in', {
      userId: user.id,
      ip,
      userAgent,
      at: new Date().toISOString(),
    });

    return { ...tokens, user: this.toProfile(user) };
  }

  private async ensurePhoneNotExists(phone: string): Promise<void> {
    const existing = await this.prisma.user.findUnique({ where: { phone } });
    if (existing) {
      throw new HttpException(
        {
          type: 'PHONE_ALREADY_EXISTS',
          title: 'Teléfono ya registrado',
          status: 409,
          detail: `El teléfono ${phone} ya está asociado a una cuenta.`,
          instance: '/api/v1/auth/register',
        },
        HttpStatus.CONFLICT,
      );
    }
  }

  private async ensureEmailNotExists(email: string): Promise<void> {
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new HttpException(
        {
          type: 'EMAIL_ALREADY_EXISTS',
          title: 'Email ya registrado',
          status: 409,
          detail: `El email ${email} ya está asociado a una cuenta.`,
          instance: '/api/v1/auth/register',
        },
        HttpStatus.CONFLICT,
      );
    }
  }

  private ensureNotSuspended(status: UserStatus): void {
    if (status === UserStatus.SUSPENDED) {
      throw new HttpException(
        {
          type: 'ACCOUNT_SUSPENDED',
          title: 'Cuenta suspendida',
          status: 403,
          detail: 'Tu cuenta está suspendida. Contacta soporte.',
          instance: '/api/v1/auth',
        },
        HttpStatus.FORBIDDEN,
      );
    }
  }

  private async checkLoginRateLimit(ip: string): Promise<void> {
    const key = `login_rate:${ip}`;
    const current = await this.redis.incr(key);
    if (current === 1) {
      await this.redis.expire(key, this.loginRateLimitWindow);
    }
    if (current > this.loginRateLimitMax) {
      throw new HttpException(
        {
          type: 'RATE_LIMITED',
          title: 'Demasiadas solicitudes',
          status: 429,
          detail: 'Has excedido el límite de intentos de login. Intenta más tarde.',
          instance: '/api/v1/auth/login',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async logAttempt(
    userId: string | null,
    ip: string,
    userAgent: string,
    success: boolean,
    reason: string | null,
  ): Promise<void> {
    await this.prisma.loginAttempt.create({
      data: { userId, ip, userAgent, success, reason },
    });
  }

  private toProfile(user: {
    id: string;
    phone: string;
    email: string | null;
    firstName: string;
    lastName: string;
    role: UserRole;
    status: UserStatus;
    avatarUrl: string | null;
    language: string;
    createdAt: Date;
    updatedAt: Date;
  }): UserProfile {
    return {
      id: user.id,
      phone: user.phone,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      status: user.status,
      avatarUrl: user.avatarUrl,
      language: user.language,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }
}
