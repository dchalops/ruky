import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Loader2, Search, Send } from 'lucide-react';

import api from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

type Audience = 'USER' | 'ROUTE' | 'ALL_PASSENGERS' | 'ALL_DRIVERS' | 'ALL';

const AUDIENCES: Record<Audience, string> = {
  USER: 'Un usuario',
  ROUTE: 'Pasajeros de una ruta',
  ALL_PASSENGERS: 'Todos los pasajeros',
  ALL_DRIVERS: 'Todos los conductores',
  ALL: 'Todos (pasajeros y conductores)',
};

interface Broadcast {
  id: string;
  title: string;
  message: string;
  audience: Audience;
  audienceLabel: string | null;
  recipients: number;
  sent: number;
  createdAt: string;
  finishedAt: string | null;
}

interface UserHit {
  id: string;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  role: string;
}

const ALL_SCHEDULES = 'ALL';

/** Quito "today" (yyyy-mm-dd). */
const todayQuito = () => new Date(Date.now() - 5 * 3600_000).toISOString().slice(0, 10);

const errorText = (e: unknown) => {
  const d = (e as { response?: { data?: { detail?: string; message?: string | string[] } } }).response?.data;
  return d?.detail ?? (Array.isArray(d?.message) ? d?.message.join(', ') : d?.message) ?? 'No se pudo enviar el aviso';
};

/**
 * Panel → Avisos: push + in-app notification written by the administration
 * for one user, the passengers of a route (date and optional schedule), all
 * passengers, all drivers or everyone. admin-bff `/announcements`.
 */
export function AnnouncementsPage() {
  const queryClient = useQueryClient();
  const [audience, setAudience] = useState<Audience>('ROUTE');
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [user, setUser] = useState<UserHit | null>(null);
  const [routeId, setRouteId] = useState('');
  const [date, setDate] = useState(todayQuito());
  const [scheduleId, setScheduleId] = useState(ALL_SCHEDULES);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const history = useQuery({
    queryKey: ['announcements'],
    queryFn: async () => (await api.get<{ data: Broadcast[] }>('/announcements')).data.data,
    refetchInterval: 5000,
  });

  const routes = useQuery({
    queryKey: ['routes-all'],
    queryFn: async () => {
      const { data } = await api.get('/routes', { params: { page: 1, perPage: 100 } });
      return (data?.data ?? []) as { id: string; name: string; shortName?: string | null }[];
    },
    enabled: audience === 'ROUTE',
  });

  const schedules = useQuery({
    queryKey: ['route-schedules', routeId],
    queryFn: async () => {
      const { data } = await api.get(`/routes/${routeId}/schedules`);
      return (Array.isArray(data) ? data : data?.data ?? []) as { id: string; departureTime: string }[];
    },
    enabled: audience === 'ROUTE' && !!routeId,
  });

  const users = useQuery({
    queryKey: ['announce-users', search],
    queryFn: async () => {
      const { data } = await api.get('/users', { params: { search, role: 'CLIENT,DRIVER', limit: 8, page: 1 } });
      return (data?.data ?? []) as UserHit[];
    },
    enabled: audience === 'USER' && search.trim().length >= 2,
  });

  const route = routes.data?.find((r) => r.id === routeId);
  const schedule = schedules.data?.find((s) => s.id === scheduleId);
  const userName = (u: UserHit) =>
    [u.firstName, u.lastName].filter(Boolean).join(' ') || u.phone || u.id.slice(0, 8);

  const label = (): string | undefined => {
    if (audience === 'USER') return user ? `${userName(user)} (${user.role === 'DRIVER' ? 'conductor' : 'pasajero'})` : undefined;
    if (audience === 'ROUTE')
      return `Ruta ${route?.shortName || route?.name || ''} · ${date}${schedule ? ` ${schedule.departureTime.slice(0, 5)}` : ' (todos los horarios)'}`;
    return AUDIENCES[audience];
  };

  const ready =
    title.trim() &&
    message.trim() &&
    (audience !== 'USER' || !!user) &&
    (audience !== 'ROUTE' || (!!routeId && !!date));

  const send = useMutation({
    mutationFn: async () =>
      (
        await api.post<Broadcast>('/announcements', {
          audience,
          title: title.trim(),
          message: message.trim(),
          audienceLabel: label(),
          userId: audience === 'USER' ? user?.id : undefined,
          routeId: audience === 'ROUTE' ? routeId : undefined,
          date: audience === 'ROUTE' ? date : undefined,
          scheduleId: audience === 'ROUTE' && scheduleId !== ALL_SCHEDULES ? scheduleId : undefined,
        })
      ).data,
    onSuccess: (b) => {
      setResult({ ok: true, text: `Aviso enviado a ${b.recipients} ${b.recipients === 1 ? 'persona' : 'personas'}.` });
      setTitle('');
      setMessage('');
      queryClient.invalidateQueries({ queryKey: ['announcements'] });
    },
    onError: (e) => setResult({ ok: false, text: errorText(e) }),
  });

  const confirmAndSend = () => {
    const wide = audience === 'ALL' || audience === 'ALL_PASSENGERS' || audience === 'ALL_DRIVERS';
    if (wide && !window.confirm(`¿Enviar este aviso a ${AUDIENCES[audience].toLowerCase()}?`)) return;
    setResult(null);
    send.mutate();
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Avisos</h1>
        <p className="text-muted-foreground">
          <BellRing className="mr-1 inline h-4 w-4" />
          Notificación push que además queda en la bandeja de la app. Elige a quién llega.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Nuevo aviso</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="space-y-3">
            <label className="block text-sm font-medium">
              Destinatarios
              <Select
                value={audience}
                onValueChange={(v) => {
                  setAudience(v as Audience);
                  setResult(null);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(AUDIENCES) as Audience[]).map((a) => (
                    <SelectItem key={a} value={a}>
                      {AUDIENCES[a]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>

            {audience === 'USER' && (
              <div className="space-y-2">
                <label className="block text-sm font-medium">
                  Buscar por nombre o teléfono
                  <div className="relative">
                    <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      className="pl-8"
                      value={search}
                      placeholder="Ej.: Ana o 0991234567"
                      onChange={(e) => {
                        setSearch(e.target.value);
                        setUser(null);
                      }}
                    />
                  </div>
                </label>
                {user ? (
                  <p className="text-sm">
                    Enviar a <strong>{userName(user)}</strong> ({user.phone}){' '}
                    <button type="button" className="text-primary underline" onClick={() => setUser(null)}>
                      cambiar
                    </button>
                  </p>
                ) : (
                  <ul className="divide-y rounded-md border text-sm">
                    {users.isFetching && <li className="p-2 text-muted-foreground">Buscando…</li>}
                    {(users.data ?? []).map((u) => (
                      <li key={u.id}>
                        <button type="button" className="w-full p-2 text-left hover:bg-muted" onClick={() => setUser(u)}>
                          {userName(u)} · {u.phone}{' '}
                          <Badge variant="secondary">{u.role === 'DRIVER' ? 'Conductor' : 'Pasajero'}</Badge>
                        </button>
                      </li>
                    ))}
                    {search.trim().length >= 2 && !users.isFetching && !users.data?.length && (
                      <li className="p-2 text-muted-foreground">Sin resultados</li>
                    )}
                  </ul>
                )}
              </div>
            )}

            {audience === 'ROUTE' && (
              <div className="grid grid-cols-2 gap-3">
                <label className="col-span-2 text-sm font-medium">
                  Ruta
                  <Select
                    value={routeId}
                    onValueChange={(v) => {
                      setRouteId(v);
                      setScheduleId(ALL_SCHEDULES);
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Elige la ruta" />
                    </SelectTrigger>
                    <SelectContent>
                      {(routes.data ?? []).map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {r.shortName ? `${r.shortName} · ` : ''}
                          {r.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                <label className="text-sm font-medium">
                  Fecha
                  <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                </label>
                <label className="text-sm font-medium">
                  Horario
                  <Select value={scheduleId} onValueChange={setScheduleId} disabled={!routeId}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL_SCHEDULES}>Todos los horarios</SelectItem>
                      {(schedules.data ?? []).map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.departureTime.slice(0, 5)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                <p className="col-span-2 text-xs text-muted-foreground">
                  Llega a los pasajeros con reserva activa (pagada) en esa ruta y fecha.
                </p>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <label className="block text-sm font-medium">
              Título
              <Input value={title} maxLength={120} placeholder="Ej.: Cambio de parada" onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="block text-sm font-medium">
              Mensaje
              <textarea
                className="mt-1 min-h-[120px] w-full rounded-md border bg-background p-2 text-sm"
                value={message}
                maxLength={1000}
                placeholder="Escribe el aviso tal como lo leerá la persona."
                onChange={(e) => setMessage(e.target.value)}
              />
            </label>
            {result && <p className={`text-sm ${result.ok ? 'text-green-700' : 'text-destructive'}`}>{result.text}</p>}
            <Button disabled={!ready || send.isPending} onClick={confirmAndSend}>
              {send.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
              Enviar aviso
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Avisos enviados</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {history.isLoading ? (
            <div className="flex justify-center p-8">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : !history.data?.length ? (
            <p className="p-8 text-center text-muted-foreground">Aún no se han enviado avisos.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50 text-left">
                  <th className="px-4 py-3">Fecha</th>
                  <th className="px-4 py-3">Aviso</th>
                  <th className="px-4 py-3">Destinatarios</th>
                  <th className="px-4 py-3">Enviados</th>
                </tr>
              </thead>
              <tbody>
                {history.data.map((b) => (
                  <tr key={b.id} className="border-b align-top">
                    <td className="whitespace-nowrap px-4 py-3 text-xs">
                      {new Date(b.createdAt).toLocaleString('es-EC', { timeZone: 'America/Guayaquil' })}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium">{b.title}</p>
                      <p className="text-xs text-muted-foreground">{b.message}</p>
                    </td>
                    <td className="px-4 py-3">{b.audienceLabel ?? AUDIENCES[b.audience]}</td>
                    <td className="px-4 py-3">
                      {b.sent}/{b.recipients}{' '}
                      {!b.finishedAt && <Badge variant="secondary">enviando…</Badge>}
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
