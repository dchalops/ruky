import type { ReactNode } from 'react';
import { useAuth } from '@/hooks/use-auth';
import { canPerform } from '@/lib/permissions';

interface RequirePermissionProps {
  action: string;
  children: ReactNode;
  fallback?: ReactNode;
}

export function RequirePermission({ action, children, fallback }: RequirePermissionProps) {
  const { user } = useAuth();
  if (!user || !canPerform(user.role, action)) {
    return <>{fallback ?? null}</>;
  }
  return <>{children}</>;
}
