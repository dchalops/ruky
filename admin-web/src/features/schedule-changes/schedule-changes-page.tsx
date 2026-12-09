import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, CalendarClock, Check, Loader2, X } from 'lucide-react';
import api from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { RequirePermission } from '@/components/ui/require-permission';

interface ScheduleChange {
  id: string;
  tripInstanceId: string;
  driverId: string;
  driverName?: string;
  routeName: string;
  fromDate: string;
  fromTime: string;
  toDate: string;
  toTime: string;
  reason: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  adminNote?: string;
  decidedAt?: string;
  createdAt: string;
  passengers: number;
}

const STATUS: Record<ScheduleChange['status'], { label: string; variant: 'default' | 'secondary' | 'destructive' | 'outline' }> = {
  PENDING: { label: 'Pendiente', variant: 'default' },
  APPROVED: { label: 'Aprobado', variant: 'secondary' },
  REJECTED: { label: 'Rechazado', variant: 'destructive' },
  CANCELLED: { label: 'Cancelado', variant: 'outline' },
};

const FILTERS: { value: string; label: string }[] = [
  { value: 'PENDING', label: 'Pendientes' },
  { value: 'APPROVED', label: 'Aprobados' },
  { value: 'REJECTED', label: 'Rechazados' },
  { value: '', label: 'Todos' },
];

const DAYS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

/** "2026-11-20T00:00:00Z" + "08:00:00" → "vie 20/11 · 08:00" */
function when(date: string, time: string) {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DAYS[day]} ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')} · ${time.slice(0, 5)}`;
}

const errorText = (e: unknown) => {
  const d = (e as { response?: { data?: { detail?: string; message?: string | string[] } } }).response?.data;
  return d?.detail ?? (Array.isArray(d?.message) ? d?.message.join(', ') : d?.message) ?? 'No se pudo guardar la decisión';
};

const textareaClass =
  'flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2';

/**
 * Panel → Cambios de horario: a driver asks (with a reason) to move a route
 * they took to another schedule; only the administration applies it.
 * Approving moves the unit and its passengers (who get a push); the driver
 * is told the decision either way.
 */
export function ScheduleChangesPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('PENDING');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const list = useQuery({
    queryKey: ['schedule-changes', status],
    queryFn: async () =>
      (await api.get<{ data: ScheduleChange[] }>('/schedule-changes', { params: status ? { status } : {} })).data.data,
    refetchInterval: 30_000,
  });

  const decide = useMutation({
    mutationFn: async ({ id, approve }: { id: string; approve: boolean }) =>
      (await api.post(`/schedule-changes/${id}/${approve ? 'approve' : 'reject'}`, { note: notes[id] ?? '' })).data,
    onSuccess: (_, v) => {
      setMessage({
        ok: true,
        text: v.approve
          ? 'Cambio aprobado: la unidad y sus pasajeros pasaron al nuevo horario y fueron notificados.'
          : 'Solicitud rechazada; se notificó al conductor.',
      });
      qc.invalidateQueries({ queryKey: ['schedule-changes'] });
    },
    onError: (e) => setMessage({ ok: false, text: errorText(e) }),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Cambios de horario</h1>
        <p className="text-muted-foreground">
          <CalendarClock className="mr-1 inline h-4 w-4" />
          Los conductores piden mover una ruta que tomaron a otro horario, con su justificación. Al aprobar, la
          unidad y sus pasajeros pasan al nuevo horario y todos reciben una notificación.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Button
            key={f.value || 'all'}
            size="sm"
            variant={status === f.value ? 'default' : 'outline'}
            onClick={() => setStatus(f.value)}
          >
            {f.label}
          </Button>
        ))}
      </div>

      {message && (
        <div
          className={`rounded-md border px-4 py-3 text-sm ${
            message.ok ? 'border-green-300 bg-green-50 text-green-800' : 'border-red-300 bg-red-50 text-red-800'
          }`}
        >
          {message.text}
        </div>
      )}

      {list.isLoading ? (
        <div className="flex justify-center p-10">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      ) : !list.data?.length ? (
        <Card>
          <CardContent className="p-10 text-center text-muted-foreground">No hay solicitudes.</CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {list.data.map((r) => (
            <Card key={r.id}>
              <CardContent className="space-y-3 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <Link to={`/drivers/${r.driverId}`} className="font-semibold text-primary hover:underline">
                      {r.driverName || r.driverId.slice(0, 8)}
                    </Link>
                    <span className="text-muted-foreground"> · {r.routeName || 'Ruta'}</span>
                  </div>
                  <Badge variant={STATUS[r.status].variant}>{STATUS[r.status].label}</Badge>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <span className="rounded-md bg-muted px-2 py-1 font-medium">{when(r.fromDate, r.fromTime)}</span>
                  <ArrowRight className="h-4 w-4 text-muted-foreground" />
                  <span className="rounded-md bg-primary/10 px-2 py-1 font-semibold text-primary">
                    {when(r.toDate, r.toTime)}
                  </span>
                  <span className="text-muted-foreground">
                    {r.passengers} {r.passengers === 1 ? 'pasajero' : 'pasajeros'} con reserva
                  </span>
                </div>
                <p className="text-sm">
                  <span className="font-medium">Justificación: </span>
                  {r.reason}
                </p>
                <p className="text-xs text-muted-foreground">
                  Solicitado {formatDateTime(r.createdAt)}
                  {r.decidedAt ? ` · decidido ${formatDateTime(r.decidedAt)}` : ''}
                  {r.adminNote ? ` · nota: ${r.adminNote}` : ''}
                </p>
                {r.status === 'PENDING' && (
                  <RequirePermission action="drivers.schedule_change">
                    <div className="space-y-2 border-t pt-3">
                      <textarea
                        className={textareaClass}
                        rows={2}
                        placeholder="Nota para el conductor (opcional)"
                        value={notes[r.id] ?? ''}
                        onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))}
                      />
                      <div className="flex justify-end gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={decide.isPending}
                          onClick={() => decide.mutate({ id: r.id, approve: false })}
                        >
                          <X className="mr-1 h-4 w-4" />
                          Rechazar
                        </Button>
                        <Button
                          size="sm"
                          disabled={decide.isPending}
                          onClick={() => {
                            if (
                              window.confirm(
                                `¿Mover la unidad a ${when(r.toDate, r.toTime)}? Se avisará a ${r.passengers} pasajero(s).`,
                              )
                            ) {
                              decide.mutate({ id: r.id, approve: true });
                            }
                          }}
                        >
                          {decide.isPending ? (
                            <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                          ) : (
                            <Check className="mr-1 h-4 w-4" />
                          )}
                          Aprobar cambio
                        </Button>
                      </div>
                    </div>
                  </RequirePermission>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
