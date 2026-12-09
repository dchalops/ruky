import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Gift, Loader2, Pencil, Plus, UserPlus } from 'lucide-react';

import api from '@/lib/api';
import { formatCurrency } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

type PromotionType =
  | 'PASSENGER_FREE_ROUTE'
  | 'PASSENGER_PRIVATE_RIDE_CREDIT'
  | 'DRIVER_SUBSCRIPTION_DAYS'
  | 'DRIVER_COMMISSION_DISCOUNT';

interface Promotion {
  id: string;
  name: string;
  description: string | null;
  audience: 'PASSENGER' | 'DRIVER';
  type: PromotionType;
  threshold: number;
  period: 'ALL_TIME' | 'MONTH';
  repeatable: boolean;
  rewardAmount: number | null;
  rewardDays: number | null;
  active: boolean;
  startsAt: string | null;
  endsAt: string | null;
  rewardsGranted: number;
}

const TYPE_INFO: Record<
  PromotionType,
  { label: string; audience: string; goal: string; amountLabel?: string; daysLabel: string }
> = {
  PASSENGER_FREE_ROUTE: {
    label: 'Pasajero · ruta gratis',
    audience: 'Pasajeros',
    goal: 'Rutas completadas',
    amountLabel: 'Valor del saldo (vacío = precio de la última ruta)',
    daysLabel: 'Días de vigencia del saldo',
  },
  PASSENGER_PRIVATE_RIDE_CREDIT: {
    label: 'Pasajero · carrera privada gratis',
    audience: 'Pasajeros',
    goal: 'Rutas completadas',
    amountLabel: 'Valor máximo de la carrera gratis (USD)',
    daysLabel: 'Días de vigencia del cupón',
  },
  DRIVER_SUBSCRIPTION_DAYS: {
    label: 'Conductor · días de suscripción gratis',
    audience: 'Conductores',
    goal: 'Rutas realizadas',
    daysLabel: 'Días gratis (1 a 90)',
  },
  DRIVER_COMMISSION_DISCOUNT: {
    label: 'Conductor · comisión reducida',
    audience: 'Conductores',
    goal: 'Rutas realizadas',
    amountLabel: 'Comisión de la plataforma (ej. 0.10 = 10 %)',
    daysLabel: 'Días que dura la comisión reducida',
  },
};

interface FormState {
  id?: string;
  name: string;
  description: string;
  type: PromotionType;
  threshold: string;
  period: 'ALL_TIME' | 'MONTH';
  repeatable: boolean;
  rewardAmount: string;
  rewardDays: string;
  active: boolean;
  endsAt: string;
}

const EMPTY: FormState = {
  name: '',
  description: '',
  type: 'PASSENGER_FREE_ROUTE',
  threshold: '5',
  period: 'ALL_TIME',
  repeatable: true,
  rewardAmount: '',
  rewardDays: '30',
  active: true,
  endsAt: '',
};

function rewardText(p: Promotion): string {
  switch (p.type) {
    case 'PASSENGER_FREE_ROUTE':
      return p.rewardAmount ? `${formatCurrency(p.rewardAmount)} de saldo` : '1 ruta gratis (saldo)';
    case 'PASSENGER_PRIVATE_RIDE_CREDIT':
      return `Carrera gratis hasta ${formatCurrency(p.rewardAmount ?? 0)}`;
    case 'DRIVER_SUBSCRIPTION_DAYS':
      return `${p.rewardDays} días de suscripción`;
    case 'DRIVER_COMMISSION_DISCOUNT':
      return `Comisión ${Math.round((p.rewardAmount ?? 0) * 100)} % por ${p.rewardDays} días`;
  }
}

export function PromotionsPage() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['promotions'],
    queryFn: async () => (await api.get<{ data: Promotion[] }>('/promotions')).data.data,
  });

  const save = useMutation({
    mutationFn: async (f: FormState) => {
      const body = {
        name: f.name.trim(),
        description: f.description.trim() || null,
        type: f.type,
        threshold: Number(f.threshold),
        period: f.period,
        repeatable: f.repeatable,
        rewardAmount: f.rewardAmount.trim() === '' ? null : Number(f.rewardAmount),
        rewardDays: f.rewardDays.trim() === '' ? null : Number(f.rewardDays),
        active: f.active,
        endsAt: f.endsAt ? new Date(`${f.endsAt}T23:59:59-05:00`).toISOString() : null,
      };
      if (f.id) await api.patch(`/promotions/${f.id}`, body);
      else await api.post('/promotions', body);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['promotions'] });
      setForm(null);
      setError(null);
    },
    onError: (e: unknown) => {
      const d = (e as { response?: { data?: { detail?: string; message?: string | string[] } } }).response?.data;
      const msg = d?.detail ?? (Array.isArray(d?.message) ? d?.message.join(', ') : d?.message);
      setError(msg ?? 'No se pudo guardar la promoción');
    },
  });

  const toggle = useMutation({
    mutationFn: async (p: Promotion) => api.patch(`/promotions/${p.id}`, { active: !p.active }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['promotions'] }),
  });

  const edit = (p: Promotion) =>
    setForm({
      id: p.id,
      name: p.name,
      description: p.description ?? '',
      type: p.type,
      threshold: String(p.threshold),
      period: p.period,
      repeatable: p.repeatable,
      rewardAmount: p.rewardAmount != null ? String(p.rewardAmount) : '',
      rewardDays: p.rewardDays != null ? String(p.rewardDays) : '',
      active: p.active,
      endsAt: p.endsAt ? p.endsAt.slice(0, 10) : '',
    });

  const info = form ? TYPE_INFO[form.type] : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Promociones</h1>
          <p className="text-muted-foreground">
            <Gift className="mr-1 inline h-4 w-4" />
            Premios por fidelidad para pasajeros y conductores. Se otorgan solos al cumplir la meta.
          </p>
        </div>
        <Button onClick={() => setForm({ ...EMPTY })}>
          <Plus className="mr-2 h-4 w-4" />
          Nueva promoción
        </Button>
      </div>

      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="flex justify-center p-10">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : !data?.length ? (
            <p className="p-10 text-center text-muted-foreground">
              Aún no hay promociones. Crea la primera con «Nueva promoción».
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50 text-left">
                  <th className="px-4 py-3">Promoción</th>
                  <th className="px-4 py-3">Para</th>
                  <th className="px-4 py-3">Meta</th>
                  <th className="px-4 py-3">Premio</th>
                  <th className="px-4 py-3">Otorgados</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {data.map((p) => (
                  <tr key={p.id} className="border-b">
                    <td className="px-4 py-3">
                      <p className="font-medium">{p.name}</p>
                      <p className="text-xs text-muted-foreground">{TYPE_INFO[p.type]?.label}</p>
                    </td>
                    <td className="px-4 py-3">{TYPE_INFO[p.type]?.audience}</td>
                    <td className="px-4 py-3">
                      {p.threshold} {p.audience === 'DRIVER' ? 'rutas' : 'viajes'}
                      {p.period === 'MONTH' ? ' / mes' : ''}
                      {p.repeatable ? ' (se repite)' : ' (una vez)'}
                    </td>
                    <td className="px-4 py-3">{rewardText(p)}</td>
                    <td className="px-4 py-3">{p.rewardsGranted}</td>
                    <td className="px-4 py-3">
                      <button type="button" onClick={() => toggle.mutate(p)} title="Activar / pausar">
                        <Badge variant={p.active ? 'success' : 'secondary'}>
                          {p.active ? 'Activa' : 'Pausada'}
                        </Badge>
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button variant="ghost" size="sm" onClick={() => edit(p)} aria-label="Editar">
                        <Pencil className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <ReferralsSection />

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{form?.id ? 'Editar promoción' : 'Nueva promoción'}</DialogTitle>
            <DialogDescription>
              Cuenta las rutas completadas desde que la promoción está activa.
            </DialogDescription>
          </DialogHeader>
          {form && info && (
            <div className="grid gap-3">
              <label className="text-sm font-medium">
                Nombre
                <Input
                  value={form.name}
                  maxLength={120}
                  placeholder="Ej.: Cliente frecuente"
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>
              <label className="text-sm font-medium">
                Tipo
                <Select
                  value={form.type}
                  onValueChange={(v) => setForm({ ...form, type: v as PromotionType })}
                  disabled={!!form.id}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(TYPE_INFO) as PromotionType[]).map((t) => (
                      <SelectItem key={t} value={t}>
                        {TYPE_INFO[t].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-sm font-medium">
                  {info.goal}
                  <Input
                    type="number"
                    min={1}
                    value={form.threshold}
                    onChange={(e) => setForm({ ...form, threshold: e.target.value })}
                  />
                </label>
                <label className="text-sm font-medium">
                  Se cuentan
                  <Select
                    value={form.period}
                    onValueChange={(v) => setForm({ ...form, period: v as 'ALL_TIME' | 'MONTH' })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="ALL_TIME">Desde siempre</SelectItem>
                      <SelectItem value="MONTH">Cada mes (se reinicia)</SelectItem>
                    </SelectContent>
                  </Select>
                </label>
              </div>
              {info.amountLabel && (
                <label className="text-sm font-medium">
                  {info.amountLabel}
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    value={form.rewardAmount}
                    onChange={(e) => setForm({ ...form, rewardAmount: e.target.value })}
                  />
                </label>
              )}
              <label className="text-sm font-medium">
                {info.daysLabel}
                <Input
                  type="number"
                  min={1}
                  value={form.rewardDays}
                  onChange={(e) => setForm({ ...form, rewardDays: e.target.value })}
                />
              </label>
              <label className="text-sm font-medium">
                Termina el (opcional)
                <Input
                  type="date"
                  value={form.endsAt}
                  onChange={(e) => setForm({ ...form, endsAt: e.target.value })}
                />
              </label>
              <label className="text-sm font-medium">
                Descripción para la app (opcional)
                <Input
                  value={form.description}
                  maxLength={500}
                  placeholder="Ej.: Completa 5 rutas y la 6.ª va por nuestra cuenta"
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </label>
              <div className="flex flex-wrap gap-6 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form.repeatable}
                    onChange={(e) => setForm({ ...form, repeatable: e.target.checked })}
                  />
                  Se repite cada vez que se cumple la meta
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form.active}
                    onChange={(e) => setForm({ ...form, active: e.target.checked })}
                  />
                  Activa
                </label>
              </div>
              {error && <p className="text-sm text-destructive">{error}</p>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>
              Cancelar
            </Button>
            <Button
              disabled={!form?.name.trim() || save.isPending}
              onClick={() => form && save.mutate(form)}
            >
              {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

interface ReferralRow {
  id: string;
  referrerId: string;
  referredId: string;
  code: string;
  status: 'PENDING' | 'REWARDED';
  referrerReward: number | null;
  referredReward: number | null;
  createdAt: string;
  rewardedAt: string | null;
}

interface ReferralsResponse {
  rewards: { referrer: number; referred: number };
  totals: { referrals: number; rewarded: number; pending: number; paid: number };
  data: ReferralRow[];
}

const shortId = (id: string) => id.slice(0, 8);
const quitoDate = (iso: string) =>
  new Date(iso).toLocaleString('es-EC', { timeZone: 'America/Guayaquil', dateStyle: 'medium', timeStyle: 'short' });

/** «Referir a un amigo» (app del pasajero): premios y referidos. */
function ReferralsSection() {
  const { data, isLoading } = useQuery({
    queryKey: ['referrals'],
    queryFn: async () => (await api.get<ReferralsResponse>('/referrals')).data,
  });

  return (
    <Card>
      <CardContent className="space-y-4 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold">
              <UserPlus className="mr-2 inline h-5 w-5" />
              Referir a un amigo
            </h2>
            <p className="text-sm text-muted-foreground">
              El pasajero comparte su código; el amigo lo ingresa antes de su primer viaje y, al completarlo, ambos
              reciben saldo a favor. Los montos se editan en Configuración → Parámetros (
              <code>REFERRAL_REWARD_REFERRER</code>, <code>REFERRAL_REWARD_REFERRED</code>; 0 = sin premio).
            </p>
          </div>
          {data && (
            <div className="flex gap-2 text-sm">
              <Badge variant="secondary">Quien invita: {formatCurrency(data.rewards.referrer)}</Badge>
              <Badge variant="secondary">Amigo: {formatCurrency(data.rewards.referred)}</Badge>
            </div>
          )}
        </div>

        {isLoading ? (
          <div className="flex justify-center p-6">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        ) : !data ? (
          <p className="text-sm text-muted-foreground">No se pudieron cargar los referidos.</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {[
                ['Códigos usados', String(data.totals.referrals)],
                ['Primer viaje completado', String(data.totals.rewarded)],
                ['Pendientes', String(data.totals.pending)],
                ['Saldo entregado', formatCurrency(data.totals.paid)],
              ].map(([label, value]) => (
                <div key={label} className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="text-xl font-bold">{value}</p>
                </div>
              ))}
            </div>
            {data.data.length === 0 ? (
              <p className="text-center text-sm text-muted-foreground">Aún nadie ha usado un código de referido.</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/50 text-left">
                    <th className="px-4 py-2">Fecha</th>
                    <th className="px-4 py-2">Código</th>
                    <th className="px-4 py-2">Invitó</th>
                    <th className="px-4 py-2">Amigo</th>
                    <th className="px-4 py-2">Estado</th>
                    <th className="px-4 py-2">Premios</th>
                  </tr>
                </thead>
                <tbody>
                  {data.data.map((r) => (
                    <tr key={r.id} className="border-b">
                      <td className="px-4 py-2">{quitoDate(r.createdAt)}</td>
                      <td className="px-4 py-2 font-mono">{r.code}</td>
                      <td className="px-4 py-2">
                        <Link className="text-primary hover:underline" to={`/clients/${r.referrerId}`}>
                          {shortId(r.referrerId)}
                        </Link>
                      </td>
                      <td className="px-4 py-2">
                        <Link className="text-primary hover:underline" to={`/clients/${r.referredId}`}>
                          {shortId(r.referredId)}
                        </Link>
                      </td>
                      <td className="px-4 py-2">
                        <Badge variant={r.status === 'REWARDED' ? 'success' : 'secondary'}>
                          {r.status === 'REWARDED' ? 'Premiado' : 'Esperando primer viaje'}
                        </Badge>
                      </td>
                      <td className="px-4 py-2">
                        {r.status === 'REWARDED'
                          ? `${formatCurrency(r.referrerReward ?? 0)} + ${formatCurrency(r.referredReward ?? 0)}`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
