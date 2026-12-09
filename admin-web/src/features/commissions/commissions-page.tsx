import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { HandCoins, Loader2 } from 'lucide-react';
import api from '@/lib/api';
import { formatCurrency, formatDateTime } from '@/lib/utils';
import type { Driver, PaginatedResponse } from '@/types';
import { Card, CardContent } from '@/components/ui/card';

interface Debtor {
  driverId: string;
  debt: number;
  lastCashTripAt: string | null;
  cashTrips: number;
}

/**
 * Panel → Comisiones: drivers who owe Ruky the commission of rides paid in
 * cash or by transfer to them. The payment is registered in the driver's
 * detail (Comisiones card).
 */
export function CommissionsPage() {
  const debtors = useQuery({
    queryKey: ['commissions'],
    queryFn: async () => (await api.get<{ data: Debtor[] }>('/commissions')).data.data,
  });
  const drivers = useQuery({
    queryKey: ['drivers-names'],
    queryFn: async () =>
      (await api.get<PaginatedResponse<Driver>>('/drivers', { params: { page: 1, limit: 100 } })).data.data ?? [],
  });
  const name = (id: string) => {
    const d = drivers.data?.find((x) => x.id === id);
    return d ? `${d.firstName} ${d.lastName}`.trim() || d.phone : id.slice(0, 8);
  };
  const total = (debtors.data ?? []).reduce((s, d) => s + d.debt, 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Comisiones por cobrar</h1>
        <p className="text-muted-foreground">
          <HandCoins className="mr-1 inline h-4 w-4" />
          Conductores por comisión que cobraron carreras en efectivo o por transferencia y deben la comisión de Ruky.
          Total por cobrar: <strong>{formatCurrency(total)}</strong>. El tope antes de bloquear se cambia en
          Configuración (DRIVER_MAX_COMMISSION_DEBT).
        </p>
      </div>
      <Card>
        <CardContent className="p-0">
          {debtors.isLoading ? (
            <div className="flex justify-center p-10">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : !debtors.data?.length ? (
            <p className="p-10 text-center text-muted-foreground">Ningún conductor debe comisiones.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50 text-left">
                  <th className="px-4 py-3">Conductor</th>
                  <th className="px-4 py-3">Debe</th>
                  <th className="px-4 py-3">Viajes en efectivo/transferencia</th>
                  <th className="px-4 py-3">Último</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {debtors.data.map((d) => (
                  <tr key={d.driverId} className="border-b">
                    <td className="px-4 py-3 font-medium">{name(d.driverId)}</td>
                    <td className="px-4 py-3 font-semibold text-destructive">{formatCurrency(d.debt)}</td>
                    <td className="px-4 py-3">{d.cashTrips}</td>
                    <td className="px-4 py-3 text-xs">{d.lastCashTripAt ? formatDateTime(d.lastCashTripAt) : '—'}</td>
                    <td className="px-4 py-3 text-right">
                      <Link className="text-primary hover:underline" to={`/drivers/${d.driverId}`}>
                        Registrar pago
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
