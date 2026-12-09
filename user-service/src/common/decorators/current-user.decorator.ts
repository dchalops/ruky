import { createParamDecorator, ExecutionContext } from '@nestjs/common';

/** Authenticated principal, built from the auth-service access token. */
export interface AuthUser {
  userId: string;
  role: string;
  jti?: string;
  /** Raw bearer token, forwarded to auth-service for identity sync. */
  token: string;
}

export const CurrentUser = createParamDecorator(
  (data: keyof AuthUser | undefined, ctx: ExecutionContext) => {
    const request = ctx.switchToHttp().getRequest();
    const user = request.user as AuthUser | undefined;
    return data ? user?.[data] : user;
  },
);
