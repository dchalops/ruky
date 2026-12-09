import { ForbiddenException } from '@nestjs/common';

export interface AuthUser {
  userId: string;
  role: string;
}

/**
 * Backend services authenticate with a short-lived HS256 JWT
 * `{sub: "<service-name>", role: "SERVICE"}` signed with the platform secret
 * (see admin-bff/src/common/auth/service-token.ts and
 * dispatch-service/internal/client/service_token.go).
 */
export const SERVICE = 'SERVICE';

/** Staff roles that may read any passenger's / driver's payment data. */
export const STAFF_READ_ROLES = ['ADMIN', 'SUPER_ADMIN', 'SUPPORT', SERVICE];

/** Allows staff/services, or the user whose id is in the path. */
export function assertSelfOrStaff(user: AuthUser | undefined, ownerId: string): void {
  if (!user) throw new ForbiddenException();
  if (STAFF_READ_ROLES.includes(user.role)) return;
  if (user.userId && user.userId === ownerId) return;
  throw new ForbiddenException({
    type: 'FORBIDDEN',
    message: 'No tienes permiso para ver esta información',
  });
}
