import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/** Raw claims of the access token issued by auth-service. */
export interface JwtPayload {
  sub: string;
  role: string;
  jti: string;
  iat: number;
  exp: number;
}

/** Authenticated principal attached to `request.user` by JwtStrategy. */
export interface AuthUser {
  userId: string;
  role: string;
  jti?: string;
}

export const CurrentUser = createParamDecorator(
  (data: keyof AuthUser | undefined, ctx: ExecutionContext): AuthUser | string | undefined => {
    const request = ctx.switchToHttp().getRequest<{ user?: AuthUser }>();
    const user = request.user;
    if (!user) return undefined;
    return data ? user[data] : user;
  },
);
