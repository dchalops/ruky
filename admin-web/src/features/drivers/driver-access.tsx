import { Badge } from '@/components/ui/badge';
import type {
  DriverAccess,
  DriverAccessReason,
  DriverBlockReason,
  SubscriptionPaymentMethod,
} from '@/types';

export const ACCESS_REASON_LABELS: Record<DriverAccessReason, string> = {
  COMMISSION_DEBT: 'Deuda de comisiones',
  SUBSCRIPTION_UNPAID: 'Suscripción vencida',
  PAYMENT_PENDING: 'Falta de pago',
  ADMINISTRATIVE: 'Inconveniente administrativo',
  OTHER: 'Otro',
};

export const BLOCK_REASON_OPTIONS: { value: DriverBlockReason; label: string }[] = [
  { value: 'PAYMENT_PENDING', label: 'Falta de pago' },
  { value: 'ADMINISTRATIVE', label: 'Inconveniente administrativo' },
  { value: 'OTHER', label: 'Otro' },
];

/** Mensaje sugerido (editable) que verá el conductor en la app según el motivo. */
export const BLOCK_MESSAGE_TEMPLATES: Record<DriverBlockReason, string> = {
  PAYMENT_PENDING:
    'Tu cuenta está bloqueada por falta de pago de la suscripción mensual. Acércate a la administración para regularizarla.',
  ADMINISTRATIVE:
    'Tu cuenta está bloqueada por un inconveniente administrativo. Comunícate con la administración de Ruky.',
  OTHER: '',
};

export const PAYMENT_METHOD_LABELS: Record<SubscriptionPaymentMethod, string> = {
  CASH: 'Efectivo',
  TRANSFER: 'Transferencia',
  CARD: 'Tarjeta',
  OTHER: 'Otro',
};

/** "2026-11" → "noviembre de 2026" */
export function formatPeriod(period: string | null | undefined): string {
  if (!period) return '—';
  const [year, month] = period.split('-').map(Number);
  if (!year || !month) return period;
  return new Intl.DateTimeFormat('es-EC', { month: 'long', year: 'numeric' }).format(new Date(year, month - 1, 1));
}

/** Suma `n` meses a un periodo YYYY-MM. */
export function addMonths(period: string, n: number): string {
  const [year, month] = period.split('-').map(Number);
  const d = new Date(year, month - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/** Badge compacto para la tabla de conductores. */
export function AccessBadge({ access }: { access?: DriverAccess | null }) {
  if (!access) return <span className="text-xs text-muted-foreground">—</span>;
  if (access.enabled) return <Badge variant="success">Habilitado</Badge>;
  if (access.reason === 'SUBSCRIPTION_UNPAID') {
    return (
      <Badge variant="warning" title={access.message ?? undefined}>
        Suscripción vencida
      </Badge>
    );
  }
  const reason = access.reason ? ACCESS_REASON_LABELS[access.reason] : null;
  return (
    <Badge variant="destructive" title={[reason, access.message].filter(Boolean).join(': ') || undefined}>
      Bloqueado
    </Badge>
  );
}
