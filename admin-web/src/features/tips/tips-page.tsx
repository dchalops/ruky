import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { HeartHandshake, Loader2 } from 'lucide-react';
import api from '@/lib/api';
import { formatCurrency, formatDateTime } from '@/lib/utils';
import type { Driver, PaginatedResponse } from '@/types';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';

interface TipsResponse {
  total: number;
  count: number;
  drivers: { driverId: string; total: number; count: number; lastAt: string | null }[];
  latest: { id: string; driverId: string; bookingId: string | null; amount: number; earnedAt: string }[];
}

/**
 * Panel → Propinas: tips passengers left when rating their driver
 * (payment-service `/admin/tips`). They are 100% for the driver, who gets
 * them in cash or by transfer: Ruky only records them.
 */
export function TipsPage() {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const tips = useQuery({
    queryKey: ['tips', from, to],
    queryFn: async () =>
      (
        await api.get<TipsResponse>('/tips', {
          params: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
        })
      ).data,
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Propinas</h1>
        <p className="text-muted-foreground">
          <HeartHandshake className="mr-1 inline h-4 w-4" />
          Propinas que los pasajeros dejaron al calificar a su conductor. Son 100% del conductor (se las entregan en
          efectivo o por transferencia); Ruky solo las registra y no cobra comisión sobre ellas.
        </p>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">
          Desde
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-44" />
        </label>
        <label className="text-sm">
          Hasta
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-44" />
        </label>
        {tips.data && (
          <p className="pb-2 text-sm">
            Total: <strong>{formatCurrency(tips.data.total)}</strong> en {tips.data.count}{' '}
            {tips.data.count === 1 ? 'propina' : 'propinas'}
          </p>
        )}
      </div>

      {tips.isLoading ? (
        <div className="flex justify-center p-10">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : !tips.data?.count ? (
        <Card>
          <CardContent className="p-10 text-center text-muted-foreground">No hay propinas en este periodo.</CardContent>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Por conductor</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3">Conductor</th>
                    <th className="px-4 py-3">Total</th>
                    <th className="px-4 py-3">Propinas</th>
                    <th className="px-4 py-3">Última</th>
                  </tr>
                </thead>
                <tbody>
                  {tips.data.drivers.map((d) => (
                    <tr key={d.driverId} className="border-b">
                      <td className="px-4 py-3 font-medium">
                        <Link className="text-primary hover:underline" to={`/drivers/${d.driverId}`}>
                          {name(d.driverId)}
                        </Link>
                      </td>
                      <td className="px-4 py-3 font-semibold">{formatCurrency(d.total)}</td>
                      <td className="px-4 py-3">{d.count}</td>
                      <td className="px-4 py-3 text-xs">{d.lastAt ? formatDateTime(d.lastAt) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Últimas propinas</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-3">Fecha</th>
                    <th className="px-4 py-3">Conductor</th>
                    <th className="px-4 py-3">Monto</th>
                  </tr>
                </thead>
                <tbody>
                  {tips.data.latest.map((t) => (
                    <tr key={t.id} className="border-b">
                      <td className="px-4 py-3 text-xs">{formatDateTime(t.earnedAt)}</td>
                      <td className="px-4 py-3">{name(t.driverId)}</td>
                      <td className="px-4 py-3 font-semibold">{formatCurrency(t.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
