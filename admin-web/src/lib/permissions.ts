import type { AdminUser } from '@/types';

type Role = AdminUser['role'];

export const ROUTE_PERMISSIONS: Record<string, Role[]> = {
  '/': ['SUPER_ADMIN', 'ADMIN'],
  '/routes': ['SUPER_ADMIN', 'ADMIN'],
  '/routes/create': ['SUPER_ADMIN', 'ADMIN'],
  '/schedules': ['SUPER_ADMIN', 'ADMIN'],
  '/categories': ['SUPER_ADMIN', 'ADMIN'],
  '/vehicles': ['SUPER_ADMIN', 'ADMIN'],
  '/drivers': ['SUPER_ADMIN', 'ADMIN'],
  '/clients': ['SUPER_ADMIN', 'ADMIN', 'SUPPORT'],
  '/bookings': ['SUPER_ADMIN', 'ADMIN', 'SUPPORT'],
  '/pricing': ['SUPER_ADMIN', 'ADMIN'],
  '/private-pricing': ['SUPER_ADMIN', 'ADMIN'],
  '/surge-zones': ['SUPER_ADMIN', 'ADMIN'],
  '/payments': ['SUPER_ADMIN', 'ADMIN'],
  '/promotions': ['SUPER_ADMIN', 'ADMIN'],
  '/ads': ['SUPER_ADMIN', 'ADMIN'],
  '/announcements': ['SUPER_ADMIN', 'ADMIN'],
  '/commissions': ['SUPER_ADMIN', 'ADMIN'],
  '/schedule-changes': ['SUPER_ADMIN', 'ADMIN'],
  '/tips': ['SUPER_ADMIN', 'ADMIN'],
  '/reports': ['SUPER_ADMIN', 'ADMIN'],
  '/support': ['SUPER_ADMIN', 'ADMIN', 'SUPPORT'],
  '/settings': ['SUPER_ADMIN', 'ADMIN'],
  '/admin-users': ['SUPER_ADMIN'],
};

export const ACTION_PERMISSIONS: Record<string, Role[]> = {
  'drivers.suspend': ['SUPER_ADMIN'],
  'drivers.vehicle': ['SUPER_ADMIN', 'ADMIN'],
  'drivers.kyc_review': ['SUPER_ADMIN'],
  'drivers.subscription': ['SUPER_ADMIN', 'ADMIN'],
  'drivers.block': ['SUPER_ADMIN', 'ADMIN'],
  'drivers.schedule_change': ['SUPER_ADMIN', 'ADMIN'],
  'users.face_reset': ['SUPER_ADMIN', 'ADMIN'],
  'pricing.edit': ['SUPER_ADMIN'],
  'settings.edit': ['SUPER_ADMIN'],
  'admin_users.manage': ['SUPER_ADMIN'],
};

export function canAccess(role: Role | undefined, route: string): boolean {
  if (!role) return false;
  // Strip dynamic segments for matching
  const base = route.replace(/\/[a-f0-9-]{36}.*/, '').replace(/\/\d+.*/, '');
  const normalized = base || '/';
  const allowedRoles = ROUTE_PERMISSIONS[normalized];
  if (!allowedRoles) return true; // routes not in map are open to all authenticated
  return allowedRoles.includes(role);
}

export function canPerform(role: Role | undefined, action: string): boolean {
  if (!role) return false;
  const allowedRoles = ACTION_PERMISSIONS[action];
  if (!allowedRoles) return true;
  return allowedRoles.includes(role);
}
