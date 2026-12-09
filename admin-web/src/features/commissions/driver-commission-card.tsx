import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HandCoins, Loader2 } from 'lucide-react';
import api from '@/lib/api';
import { formatCurrency, formatDateTime } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { RequirePermission } from '@/components/ui/require-permission';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export interface CommissionDetail {
  driverId: string;
  debt: number;
  charges: { id: string; type: string; fare: number; commission: number; earnedAt: string }[];
  payments: {
    id: string;
    amount: number;
    method: 'CASH' | 'TRANSFER';
    reference: string | null;
    note: string | null;
    createdAt: string;
  }[];
}

const errorText = (e: unknown) => {
  const d = (e as { response?: { data?: { detail?: string; message?: string | string[] } } }).response?.data;
  return d?.detail ?? (Array.isArray(d?.message) ? d?.message.join(', ') : d?.message) ?? 'No se pudo registrar el pago';
};

/**
 * Commission the driver owes Ruky for rides the passenger paid in cash or by
 * transfer to the driver (payment-service `/admin/commissions`). Registering
 * a payment lowers the debt and lifts a COMMISSION_DEBT block.
 */
export function DriverCommissionCard({ driverId }: { driverId: string }) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'CASH' | 'TRANSFER'>('TRANSFER');
  const [reference, setReference] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const { data, isLoading } = useQuery<CommissionDetail>({
    queryKey: ['commission', driverId],
    queryFn: async () => (await api.get(`/commissions/${driverId}`)).data,
  });

  const pay = useMutation({
    mutationFn: async () =>
      (
        await api.post<CommissionDetail>(`/commissions/${driverId}/payments`, {
          amount: Number(amount.replace(',', '.')),
          method,
          reference: reference.trim() || undefined,
        })
      ).data,
    onSuccess: (d) => {
      queryClient.setQueryData(['commission', driverId], d);
      queryClient.invalidateQueries({ queryKey: ['commissions'] });
      queryClient.invalidateQueries({ queryKey: ['driver', driverId] });
      queryClient.invalidateQueries({ queryKey: ['driver-subscription', driverId] });
      setAmount('');
      setReference('');
      setMessage({ ok: true, text: `Pago registrado. Deuda actual: ${formatCurrency(d.debt)}.` });
    },
    onError: (e) => setMessage({ ok: false, text: errorText(e) }),
  });

  const value = Number(amount.replace(',', '.'));

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <HandCoins className="h-4 w-4" />
          Comisiones (carreras en efectivo / transferencia)
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {isLoading || !data ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-muted-foreground">Debe a Ruky:</span>
              {data.debt > 0 ? (
                <Badge variant="destructive" className="text-sm">
                  {formatCurrency(data.debt)}
                </Badge>
              ) : (
                <Badge variant="success">Al día</Badge>
              )}
            </div>

            <RequirePermission action="drivers.vehicle">
              <div className="flex flex-wrap items-end gap-2">
                <label className="text-xs font-medium">
                  Monto (USD)
                  <Input
                    className="w-28"
                    inputMode="decimal"
                    value={amount}
                    placeholder={data.debt > 0 ? data.debt.toFixed(2) : '0.00'}
                    onChange={(e) => setAmount(e.target.value)}
                  />
                </label>
                <label className="text-xs font-medium">
                  Forma
                  <Select value={method} onValueChange={(v) => setMethod(v as 'CASH' | 'TRANSFER')}>
                    <SelectTrigger className="w-36">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="TRANSFER">Transferencia</SelectItem>
                      <SelectItem value="CASH">Efectivo</SelectItem>
                    </SelectContent>
                  </Select>
                </label>
                <label className="text-xs font-medium">
                  Comprobante / referencia
                  <Input className="w-44" value={reference} maxLength={80} onChange={(e) => setReference(e.target.value)} />
                </label>
                <Button size="sm" disabled={!(value > 0) || pay.isPending} onClick={() => { setMessage(null); pay.mutate(); }}>
                  {pay.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Registrar pago
                </Button>
                {data.debt > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => setAmount(data.debt.toFixed(2))}>
                    Todo ({formatCurrency(data.debt)})
                  </Button>
                )}
              </div>
            </RequirePermission>
            {message && <p className={message.ok ? 'text-green-700' : 'text-destructive'}>{message.text}</p>}

            <div className="grid gap-4 md:grid-cols-2">
              <div>
                <p className="mb-1 font-medium">Últimas comisiones</p>
                {data.charges.length === 0 ? (
                  <p className="text-muted-foreground">Sin viajes con comisión.</p>
                ) : (
                  <ul className="max-h-48 space-y-1 overflow-auto text-xs">
                    {data.charges.map((c) => (
                      <li key={c.id} className="flex justify-between gap-2 border-b py-1">
                        <span>
                          {formatDateTime(c.earnedAt)} · {c.type === 'PRIVATE_RIDE' ? 'Carrera' : 'Ruta'} {formatCurrency(c.fare)}
                        </span>
                        <span className="font-medium">{formatCurrency(c.commission)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <p className="mb-1 font-medium">Pagos recibidos</p>
                {data.payments.length === 0 ? (
                  <p className="text-muted-foreground">Aún no ha pagado comisiones.</p>
                ) : (
                  <ul className="max-h-48 space-y-1 overflow-auto text-xs">
                    {data.payments.map((p) => (
                      <li key={p.id} className="flex justify-between gap-2 border-b py-1">
                        <span>
                          {formatDateTime(p.createdAt)} · {p.method === 'CASH' ? 'Efectivo' : 'Transferencia'}
                          {p.reference ? ` · ${p.reference}` : ''}
                        </span>
                        <span className="font-medium text-green-700">{formatCurrency(p.amount)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
