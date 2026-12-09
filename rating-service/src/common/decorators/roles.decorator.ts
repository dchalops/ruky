import { SetMetadata } from '@nestjs/common';

export const ROLES_KEY = 'roles';
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles);

/** Admin roles allowed to manage reports and blocks (RBAC: SUPER_ADMIN ⊇ ADMIN). */
export const ADMIN_ROLES = ['ADMIN', 'SUPER_ADMIN'] as const;
