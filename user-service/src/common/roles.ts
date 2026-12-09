export const Role = {
  CLIENT: 'CLIENT',
  DRIVER: 'DRIVER',
  ADMIN: 'ADMIN',
  SUPER_ADMIN: 'SUPER_ADMIN',
  SUPPORT: 'SUPPORT',
  /** Service-to-service token (e.g. admin-bff `{ sub: 'admin-bff', role: 'SERVICE' }`): read-only staff endpoints only. */
  SERVICE: 'SERVICE',
} as const;

export type RoleName = (typeof Role)[keyof typeof Role];

export const ADMIN_ROLES: RoleName[] = [Role.ADMIN, Role.SUPER_ADMIN];
export const STAFF_ROLES: RoleName[] = [Role.ADMIN, Role.SUPER_ADMIN, Role.SUPPORT];

/** Read-only driver management (admin-web Conductores = ADMIN, SUPER_ADMIN) + internal services. */
export const DRIVER_READ_ROLES: RoleName[] = [Role.ADMIN, Role.SUPER_ADMIN, Role.SERVICE];
/** Read-only staff access including SUPPORT + internal services. */
export const STAFF_READ_ROLES: RoleName[] = [...STAFF_ROLES, Role.SERVICE];
