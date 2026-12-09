import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User, UserRole, UserStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { TokensService } from '../tokens/tokens.service';
import { FaceEngineService, FaceObservation, bytesToEmbedding, embeddingToBytes } from './face-engine.service';
import { FaceVerifyDto } from './dto/face.dto';

const INSTANCE = '/api/v1/auth/face';
/** Only app users sign in with their face; staff keeps email + password (+2FA). */
const FACE_ROLES: UserRole[] = [UserRole.CLIENT, UserRole.DRIVER];

export const faceLockKey = (userId: string) => `face_lock:${userId}`;
export const faceFailKey = (userId: string) => `face_fail:${userId}`;

export interface FaceChallengeResult {
  challengeId: string;
  expiresAt: Date;
  accountExists: boolean;
  faceEnrolled: boolean;
  /** The account can already sign in to the driver app. */
  isDriver: boolean;
}

export interface FaceLoginResult {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: User;
  /** The face was saved in this call (new account, or first face login). */
  enrolled: boolean;
  isNewUser: boolean;
  /** A passenger account was registered as driver in this call. */
  becameDriver: boolean;
}

/**
 * Sign-in with the face instead of an SMS OTP (no SMS provider cost).
 *
 * 1. `challenge` → single-use id (Redis, short TTL) bound to the phone.
 * 2. The app captures two frames: looking straight at the camera and with the
 *    head turned to one side (active liveness; the server re-checks the angles,
 *    that both frames are the same person and the liveness model score).
 * 3. `verify`:
 *    - unknown phone + register (passenger app) → new CLIENT, face enrolled;
 *    - account without a face yet (accounts created before this feature, or
 *      reset from the panel) → the face is enrolled (trust on first use);
 *    - otherwise the frontal frame must match the stored template.
 *    After FACE_MAX_ATTEMPTS mismatches the account is locked for
 *    FACE_LOCK_SECONDS; staff can reset the face from the panel.
 *
 * The phone number itself is not verified (accepted trade-off: no SMS). For
 * drivers, staff compare the enrolled face with the ID card during KYC.
 */
@Injectable()
export class FaceAuthService {
  private readonly logger = new Logger(FaceAuthService.name);
  private readonly cfg: {
    matchThreshold: number;
    samePersonThreshold: number;
    minLiveness: number;
    minReal: number;
    frontMaxYaw: number;
    turnMinYaw: number;
    minSize: number;
    maxAttempts: number;
    lockSeconds: number;
    challengeTtl: number;
    rateMax: number;
    rateWindow: number;
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly rabbitmq: RabbitMQService,
    private readonly tokens: TokensService,
    private readonly engine: FaceEngineService,
    config: ConfigService,
  ) {
    const num = (key: string) => Number(config.getOrThrow(key));
    this.cfg = {
      matchThreshold: num('FACE_MATCH_THRESHOLD'),
      samePersonThreshold: num('FACE_SAME_PERSON_THRESHOLD'),
      minLiveness: num('FACE_MIN_LIVENESS'),
      minReal: num('FACE_MIN_REAL'),
      frontMaxYaw: num('FACE_FRONT_MAX_YAW'),
      turnMinYaw: num('FACE_TURN_MIN_YAW'),
      minSize: num('FACE_MIN_SIZE'),
      maxAttempts: num('FACE_MAX_ATTEMPTS'),
      lockSeconds: num('FACE_LOCK_SECONDS'),
      challengeTtl: num('FACE_CHALLENGE_TTL_SECONDS'),
      rateMax: num('LOGIN_RATE_LIMIT_MAX'),
      rateWindow: num('LOGIN_RATE_LIMIT_WINDOW_SECONDS'),
    };
  }

  async challenge(phone: string, ip: string): Promise<FaceChallengeResult> {
    await this.checkRateLimit(ip);
    const user = await this.prisma.user.findUnique({
      where: { phone },
      include: { faceTemplate: { select: { userId: true } } },
    });
    if (user) {
      this.ensureCanUseFace(user);
      await this.ensureNotLocked(user.id);
    }

    const challengeId = randomUUID();
    await this.redis.set(`face_ch:${challengeId}`, JSON.stringify({ phone }), this.cfg.challengeTtl);
    return {
      challengeId,
      expiresAt: new Date(Date.now() + this.cfg.challengeTtl * 1000),
      accountExists: !!user,
      faceEnrolled: !!user?.faceTemplate,
      isDriver: user?.role === UserRole.DRIVER,
    };
  }

  async verify(dto: FaceVerifyDto, ip: string, userAgent: string): Promise<FaceLoginResult> {
    await this.checkRateLimit(ip);
    await this.consumeChallenge(dto.challengeId, dto.phone);

    let user = await this.prisma.user.findUnique({ where: { phone: dto.phone }, include: { faceTemplate: true } });
    if (!user && !dto.register) {
      await this.logAttempt(null, ip, userAgent, false, 'PHONE_NOT_FOUND');
      throw problem(HttpStatus.NOT_FOUND, 'PHONE_NOT_FOUND', 'Teléfono no registrado', `No existe una cuenta con el teléfono ${dto.phone}`);
    }
    if (user) {
      this.ensureCanUseFace(user);
      await this.ensureNotLocked(user.id);
    }
    // Passenger app → CLIENT session for any account (drivers can ride too);
    // driver app → DRIVER session (registering converts a passenger account).
    const app = dto.app ?? (dto.register || user?.role !== UserRole.DRIVER ? 'PASSENGER' : 'DRIVER');
    if (app === 'DRIVER' && user && user.role !== UserRole.DRIVER && !dto.register) {
      throw problem(
        HttpStatus.FORBIDDEN,
        'NOT_A_DRIVER',
        'Aún no eres conductor',
        'Esta cuenta es de pasajero. Regístrate como conductor para usar esta app.',
      );
    }

    const front = await this.engine.analyze(decodeImage(dto.frontImage));
    const turn = await this.engine.analyze(decodeImage(dto.turnImage));
    this.checkCapture(front, turn);

    // Presentation-attack signals count as failed attempts for existing accounts.
    const spoofReason = this.spoofReason(front, turn);
    if (spoofReason) {
      if (user) await this.registerFailure(user.id, ip, userAgent, 'FACE_LIVENESS_FAILED');
      this.logger.warn(`Face liveness rejected for ${dto.phone}: ${spoofReason}`);
      throw problem(
        HttpStatus.UNAUTHORIZED,
        'FACE_LIVENESS_FAILED',
        'No pudimos confirmar que eres tú',
        'Usa la cámara frontal en vivo, con buena luz y sin lentes oscuros ni gorra, y sigue las indicaciones.',
      );
    }

    let enrolled = false;
    let isNewUser = false;
    const photo = decodeImage(dto.frontImage);

    if (!user) {
      // Phone-first sign-up (passenger app). Name is completed afterwards on
      // "complete profile" (user-service → user.profile_updated).
      const created = await this.prisma.user.create({
        data: {
          phone: dto.phone,
          firstName: '',
          lastName: '',
          role: app === 'DRIVER' ? UserRole.DRIVER : UserRole.CLIENT,
          status: UserStatus.ACTIVE,
          faceTemplate: {
            create: { embedding: embeddingToBytes(front.embedding), modelVersion: this.engine.modelVersion, photo, lastVerifiedAt: new Date() },
          },
        },
      });
      user = { ...created, faceTemplate: null };
      enrolled = true;
      isNewUser = true;
      const now = new Date().toISOString();
      await this.rabbitmq.publish('user.registered', { userId: created.id, role: created.role, phone: created.phone, registeredAt: now });
      await this.rabbitmq.publish('user.verified', { userId: created.id, verifiedAt: now, method: 'FACE' });
    } else if (!user.faceTemplate) {
      await this.prisma.faceTemplate.create({
        data: { userId: user.id, embedding: embeddingToBytes(front.embedding), modelVersion: this.engine.modelVersion, photo, lastVerifiedAt: new Date() },
      });
      enrolled = true;
      if (user.status === UserStatus.PENDING_VERIFICATION) {
        user = { ...(await this.prisma.user.update({ where: { id: user.id }, data: { status: UserStatus.ACTIVE } })), faceTemplate: null };
        await this.rabbitmq.publish('user.verified', { userId: user.id, verifiedAt: new Date().toISOString(), method: 'FACE' });
      }
      this.logger.log(`Face enrolled for user ${user.id} (first face login)`);
    } else {
      const score = this.engine.similarity(front.embedding, bytesToEmbedding(user.faceTemplate.embedding));
      if (score < this.cfg.matchThreshold) {
        this.logger.warn(`Face mismatch for user ${user.id} (similarity ${score.toFixed(3)})`);
        const remaining = await this.registerFailure(user.id, ip, userAgent, 'FACE_MISMATCH');
        throw problem(
          HttpStatus.UNAUTHORIZED,
          'FACE_MISMATCH',
          'El rostro no coincide',
          `El rostro no coincide con el registrado en esta cuenta. Te quedan ${remaining} ${remaining === 1 ? 'intento' : 'intentos'}.`,
        );
      }
      await this.prisma.faceTemplate.update({ where: { userId: user.id }, data: { lastVerifiedAt: new Date() } });
    }

    // Passenger registering in the driver app (face already verified): now
    // also a driver. user-service creates the driver profile (KYC pending).
    let becameDriver = false;
    if (app === 'DRIVER' && user.role === UserRole.CLIENT) {
      user = { ...(await this.prisma.user.update({ where: { id: user.id }, data: { role: UserRole.DRIVER } })), faceTemplate: null };
      becameDriver = true;
      await this.rabbitmq.publish('user.registered', {
        userId: user.id,
        role: UserRole.DRIVER,
        phone: user.phone,
        registeredAt: new Date().toISOString(),
      });
      this.logger.log(`User ${user.id} registered as driver (was passenger)`);
    }

    await this.redis.del(faceFailKey(user.id));
    await this.logAttempt(user.id, ip, userAgent, true, enrolled ? 'FACE_ENROLLED' : 'FACE_MATCH');
    const sessionRole = app === 'DRIVER' ? UserRole.DRIVER : UserRole.CLIENT;
    const pair = await this.tokens.emitTokenPair(user.id, sessionRole);
    await this.rabbitmq.publish('user.logged_in', { userId: user.id, ip, userAgent, method: 'FACE', at: new Date().toISOString() });

    const { faceTemplate: _omit, ...plainUser } = user;
    // `role` = the session's role (what this app's token allows).
    return { ...pair, user: { ...plainUser, role: sessionRole } as User, enrolled, isNewUser, becameDriver };
  }

  // ── checks ──

  private checkCapture(front: FaceObservation, turn: FaceObservation): void {
    for (const [obs, label] of [
      [front, 'la foto de frente'],
      [turn, 'la foto con la cabeza girada'],
    ] as const) {
      if (obs.count === 0) {
        throw captureProblem('FACE_NOT_DETECTED', `No detectamos tu rostro en ${label}. Ubícate frente a la cámara con buena luz.`);
      }
      if (obs.count > 1) {
        throw captureProblem('FACE_MULTIPLE', 'Solo debe aparecer una persona frente a la cámara.');
      }
      if (obs.size < this.cfg.minSize) {
        throw captureProblem('FACE_TOO_SMALL', 'Acerca un poco más el teléfono a tu rostro.');
      }
    }
    if (Math.abs(front.yaw) > this.cfg.frontMaxYaw) {
      throw captureProblem('FACE_NOT_FRONTAL', 'En la primera foto mira directo a la cámara.');
    }
    if (Math.abs(turn.yaw - front.yaw) < this.cfg.turnMinYaw) {
      throw captureProblem('FACE_NO_TURN', 'No detectamos el giro de la cabeza. Gírala hacia un lado cuando se te indique.');
    }
  }

  /** Reason the capture looks like a presentation attack, or null. */
  private spoofReason(front: FaceObservation, turn: FaceObservation): string | null {
    const samePerson = this.engine.similarity(front.embedding, turn.embedding);
    if (samePerson < this.cfg.samePersonThreshold) return `frames differ (similarity ${samePerson.toFixed(3)})`;
    if (front.live < this.cfg.minLiveness) return `liveness ${front.live.toFixed(2)}`;
    if (this.cfg.minReal > 0 && front.real < this.cfg.minReal) return `antispoof ${front.real.toFixed(2)}`;
    return null;
  }

  private ensureCanUseFace(user: User): void {
    if (user.status === UserStatus.SUSPENDED) {
      throw problem(HttpStatus.FORBIDDEN, 'ACCOUNT_SUSPENDED', 'Cuenta suspendida', 'Tu cuenta está suspendida. Contacta soporte.');
    }
    if (user.status === UserStatus.DELETED) {
      throw problem(HttpStatus.FORBIDDEN, 'ACCOUNT_DELETED', 'Cuenta eliminada', 'Esta cuenta fue eliminada.');
    }
    if (!FACE_ROLES.includes(user.role)) {
      throw problem(
        HttpStatus.FORBIDDEN,
        'FACE_LOGIN_NOT_ALLOWED',
        'Acceso no permitido',
        'Las cuentas del panel inician sesión con correo y contraseña.',
      );
    }
  }

  private async ensureNotLocked(userId: string): Promise<void> {
    if (!(await this.redis.exists(faceLockKey(userId)))) return;
    const ttl = Math.max(await this.redis.ttl(faceLockKey(userId)), 60);
    throw problem(
      HttpStatus.TOO_MANY_REQUESTS,
      'FACE_LOCKED',
      'Demasiados intentos',
      `Superaste los ${this.cfg.maxAttempts} intentos de reconocimiento facial. Intenta en ${Math.ceil(ttl / 60)} min o contacta a soporte para restablecer tu rostro.`,
    );
  }

  /** Counts a failed attempt; locks the account at the limit. Returns attempts left. */
  private async registerFailure(userId: string, ip: string, userAgent: string, reason: string): Promise<number> {
    await this.logAttempt(userId, ip, userAgent, false, reason);
    const fails = await this.redis.incr(faceFailKey(userId));
    if (fails === 1) await this.redis.expire(faceFailKey(userId), 3600);
    if (fails >= this.cfg.maxAttempts) {
      await this.redis.set(faceLockKey(userId), '1', this.cfg.lockSeconds);
      await this.redis.del(faceFailKey(userId));
      this.logger.warn(`Face login locked for user ${userId} (${fails} failed attempts)`);
      await this.ensureNotLocked(userId); // throws FACE_LOCKED
    }
    return this.cfg.maxAttempts - fails;
  }

  private async consumeChallenge(challengeId: string, phone: string): Promise<void> {
    const key = `face_ch:${challengeId}`;
    const raw = await this.redis.get(key);
    await this.redis.del(key);
    let boundPhone: string | undefined;
    try {
      boundPhone = raw ? (JSON.parse(raw) as { phone?: string }).phone : undefined;
    } catch {
      boundPhone = undefined;
    }
    if (boundPhone !== phone) {
      throw problem(
        HttpStatus.BAD_REQUEST,
        'FACE_CHALLENGE_INVALID',
        'Verificación vencida',
        'La verificación venció o ya se usó. Vuelve a intentarlo.',
      );
    }
  }

  private async checkRateLimit(ip: string): Promise<void> {
    const key = `face_rate:${ip}`;
    const current = await this.redis.incr(key);
    if (current === 1) await this.redis.expire(key, this.cfg.rateWindow);
    // challenge + verify = 2 requests per attempt.
    if (current > this.cfg.rateMax * 2) {
      throw problem(HttpStatus.TOO_MANY_REQUESTS, 'RATE_LIMITED', 'Demasiadas solicitudes', 'Demasiados intentos de inicio de sesión. Intenta más tarde.');
    }
  }

  private async logAttempt(userId: string | null, ip: string, userAgent: string, success: boolean, reason: string | null) {
    await this.prisma.loginAttempt.create({ data: { userId, ip, userAgent, success, reason } });
  }
}

function problem(status: HttpStatus, type: string, title: string, detail: string): HttpException {
  return new HttpException({ type, title, status, detail, instance: INSTANCE }, status);
}

function captureProblem(type: string, detail: string): HttpException {
  return problem(HttpStatus.UNPROCESSABLE_ENTITY, type, 'Captura no válida', detail);
}

/** base64 or data URL → JPEG bytes. */
function decodeImage(value: string): Buffer {
  const comma = value.startsWith('data:') ? value.indexOf(',') : -1;
  const buf = Buffer.from(comma >= 0 ? value.slice(comma + 1) : value, 'base64');
  if (buf.length < 100 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    throw problem(HttpStatus.UNPROCESSABLE_ENTITY, 'FACE_IMAGE_INVALID', 'Imagen no válida', 'La foto debe ser JPEG. Vuelve a intentarlo.');
  }
  return buf;
}
