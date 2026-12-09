import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AuthUser } from '../decorators/current-user.decorator';

/** Claims emitted by auth-service TokensService.emitTokenPair (HS256). */
interface JwtPayload {
  sub: string;
  role: string;
  jti?: string;
  iat: number;
  exp: number;
}

const extractBearer = ExtractJwt.fromAuthHeaderAsBearerToken();

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(config: ConfigService) {
    super({
      jwtFromRequest: extractBearer,
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      algorithms: ['HS256'],
      passReqToCallback: true,
    });
  }

  validate(req: unknown, payload: JwtPayload): AuthUser {
    return {
      userId: payload.sub,
      role: payload.role,
      jti: payload.jti,
      token: extractBearer(req as never) ?? '',
    };
  }
}
