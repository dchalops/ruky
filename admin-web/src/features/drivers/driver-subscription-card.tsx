import { useCallback, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, CheckCircle2, Loader2, Lock, LockOpen, Pencil, Wallet, XCircle } from 'lucide-react';
import api from '@/lib/api';
import { cn, formatCurrency, formatDateTime } from '@/lib/utils';
import { useAuth } from '@/hooks/use-auth';
import { canPerform } from '@/lib/permissions';
import type {
  BlockDriverInput,
  DriverBlockReason,
  DriverSubscription,
  RecordSubscriptionPaymentInput,
  SubscriptionPaymentMethod,
  BillingMode,
} from '@/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  ACCESS_REASON_LABELS,
  BLOCK_MESSAGE_TEMPLATES,
  BLOCK_REASON_OPTIONS,
  PAYMENT_METHOD_LABELS,
  addMonths,
  formatPeriod,
} from './driver-access';

// ---------- helpers ----------

const MESSAGE_MIN = 5;
const MESSAGE_MAX = 500;
const NOTE_MAX = 300;

function apiErrorMessage(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: { detail?: unknown; message?: unknown } } })?.response?.data;
  const detail = data?.detail ?? data?.message;
  if (Array.isArray(detail)) return detail.join('. ');
  if (typeof detail === 'string' && detail.trim()) return detail;
  return fallback;
}

const textareaClass =
  'flex w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

interface Toast {
  kind: 'success' | 'error';
  text: string;
}

function ToastNotice({ toast, onClose }: { toast: Toast | null; onClose: () => void }) {
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
  }, [toast, onClose]);
  if (!toast) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'fixed bottom-6 right-6 z-[100] flex max-w-sm items-start gap-2 rounded-md border px-4 py-3 text-sm shadow-lg',
        toast.kind === 'success'
          ? 'border-green-200 bg-green-50 text-green-900'
          : 'border-red-200 bg-red-50 text-red-900',
      )}
    >
      {toast.kind === 'success' ? (
        <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" />
      ) : (
        <XCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
      )}
      <span>{toast.text}</span>
    </div>
  );
}

// ---------- component ----------

export function DriverSubscriptionCard({ driverId }: { driverId: string }) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const canRecordPayment = canPerform(user?.role, 'drivers.subscription');
  const canBlock = canPerform(user?.role, 'drivers.block');

  const [toast, setToast] = useState<Toast | null>(null);
  const closeToast = useCallback(() => setToast(null), []);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [blockMode, setBlockMode] = useState<'create' | 'edit' | null>(null);
  const [unblockOpen, setUnblockOpen] = useState(false);

  const queryKey = ['driver-subscription', driverId];
  const {
    data: sub,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery<DriverSubscription>({
    queryKey,
    queryFn: async () => (await api.get(`/drivers/${driverId}/subscription`)).data,
    enabled: !!driverId,
    retry: 1,
  });

  const applyView = (view: DriverSubscription) => {
    queryClient.setQueryData(queryKey, view);
    queryClient.invalidateQueries({ queryKey: ['driver', driverId] });
    queryClient.invalidateQueries({ queryKey: ['drivers'] });
  };

  const paymentMutation = useMutation({
    mutationFn: async (input: RecordSubscriptionPaymentInput) =>
      (await api.post<DriverSubscription>(`/drivers/${driverId}/subscription/payments`, input)).data,
    onSuccess: (view, input) => {
      applyView(view);
      setPaymentOpen(false);
      setToast({
        kind: 'success',
        text: `Pago registrado (${input.months} ${input.months === 1 ? 'mes' : 'meses'}). Suscripción al día hasta ${formatPeriod(view.paidThrough)}.`,
      });
    },
  });

  const blockMutation = useMutation({
    mutationFn: async (input: BlockDriverInput) =>
      (await api.put<DriverSubscription>(`/drivers/${driverId}/block`, input)).data,
    onSuccess: (view) => {
      applyView(view);
      setToast({
        kind: 'success',
        text: blockMode === 'edit' ? 'Mensaje de bloqueo actualizado.' : 'Conductor bloqueado.',
      });
      setBlockMode(null);
    },
  });

  const billingMutation = useMutation({
    mutationFn: async (mode: BillingMode | null) =>
      (await api.put<DriverSubscription>(`/drivers/${driverId}/billing-mode`, { mode })).data,
    onSuccess: (view) => {
      applyView(view);
      setToast({
        kind: 'success',
        text:
          view.billingMode === 'COMMISSION'
            ? 'Modalidad: comisión por viaje (sin mensualidad).'
            : 'Modalidad: suscripción mensual (sin comisión).',
      });
    },
    onError: (err) => setToast({ kind: 'error', text: apiErrorMessage(err, 'No se pudo cambiar la modalidad de cobro.') }),
  });

  const unblockMutation = useMutation({
    mutationFn: async () => (await api.delete<DriverSubscription>(`/drivers/${driverId}/block`)).data,
    onSuccess: (view) => {
      applyView(view);
      setUnblockOpen(false);
      setToast({ kind: 'success', text: 'Conductor desbloqueado.' });
    },
    onError: (err) => {
      setUnblockOpen(false);
      setToast({ kind: 'error', text: apiErrorMessage(err, 'No se pudo desbloquear al conductor.') });
    },
  });

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <Wallet className="h-4 w-4" />
          Suscripción y acceso
        </CardTitle>
        {sub && (
          <div className="flex flex-wrap items-center gap-2">
            {canRecordPayment && (
              <Button size="sm" onClick={() => { paymentMutation.reset(); setPaymentOpen(true); }}>
                <CalendarCheck className="mr-2 h-4 w-4" />
                Registrar pago
              </Button>
            )}
            {canBlock &&
              (sub.block ? (
                <>
                  <Button size="sm" variant="outline" onClick={() => { blockMutation.reset(); setBlockMode('edit'); }}>
                    <Pencil className="mr-2 h-4 w-4" />
                    Editar mensaje
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setUnblockOpen(true)}>
                    <LockOpen className="mr-2 h-4 w-4" />
                    Desbloquear
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="destructive" onClick={() => { blockMutation.reset(); setBlockMode('create'); }}>
                  <Lock className="mr-2 h-4 w-4" />
                  Bloquear
                </Button>
              ))}
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-6">
        {isLoading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : isError || !sub ? (
          <div className="flex items-center justify-between gap-4 rounded-md border border-dashed p-4 text-sm">
            <span className="text-muted-foreground">
              {apiErrorMessage(error, 'No se pudo cargar la suscripción del conductor.')}
            </span>
            <Button size="sm" variant="outline" onClick={() => refetch()}>
              Reintentar
            </Button>
          </div>
        ) : (
          <>
            {/* Modalidad de cobro: mensualidad O comisión */}
            <div className="flex flex-wrap items-end justify-between gap-3 rounded-md border bg-muted/30 p-3">
              <div className="space-y-1">
                <p className="text-sm font-medium">Modalidad de cobro</p>
                <p className="text-xs text-muted-foreground">
                  {sub.billingMode === 'COMMISSION'
                    ? 'Comisión por cada viaje; no paga mensualidad ni se bloquea por falta de pago.'
                    : 'Paga la mensualidad; no se le cobra comisión por los viajes.'}
                </p>
              </div>
              <Select
                value={sub.billingModeOverride ?? 'DEFAULT'}
                disabled={!canRecordPayment || billingMutation.isPending}
                onValueChange={(v) => billingMutation.mutate(v === 'DEFAULT' ? null : (v as BillingMode))}
              >
                <SelectTrigger className="w-[260px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="DEFAULT">
                    Global ({sub.defaultBillingMode === 'COMMISSION' ? 'comisión' : 'suscripción'})
                  </SelectItem>
                  <SelectItem value="SUBSCRIPTION">Suscripción mensual</SelectItem>
                  <SelectItem value="COMMISSION">Comisión por viaje</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Estado */}
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1">
                <p className="text-sm font-medium text-muted-foreground">Acceso a la app</p>
                <div className="flex flex-wrap items-center gap-2">
                  {sub.access.enabled ? (
                    <Badge variant="success">Habilitado</Badge>
                  ) : (
                    <Badge variant="destructive">Bloqueado</Badge>
                  )}
                  {!sub.access.enabled && sub.access.reason && (
                    <span className="text-sm">{ACCESS_REASON_LABELS[sub.access.reason]}</span>
                  )}
                </div>
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-muted-foreground">Suscripción</p>
                {sub.subscriptionActive ? (
                  <p className="text-sm">
                    Suscripción al día hasta <span className="font-medium">{formatPeriod(sub.paidThrough)}</span>
                  </p>
                ) : (
                  <p className="text-sm text-destructive">
                    {sub.paidThrough
                      ? `Suscripción vencida (último mes pagado: ${formatPeriod(sub.paidThrough)})`
                      : 'Suscripción vencida / sin pagos'}
                  </p>
                )}
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-muted-foreground">Cuota mensual</p>
                <p className="text-sm">
                  {formatCurrency(sub.monthlyFee)} <span className="text-muted-foreground">{sub.currency}</span>
                </p>
              </div>
            </div>

            {/* Bloqueo vigente */}
            {sub.block && (
              <div className="rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-900">
                <p className="font-medium">
                  Bloqueo administrativo: {ACCESS_REASON_LABELS[sub.block.reason]}
                  <span className="ml-2 font-normal text-red-800/80">desde {formatDateTime(sub.block.blockedAt)}</span>
                </p>
                <p className="mt-1 whitespace-pre-wrap">«{sub.block.message}»</p>
                <p className="mt-1 text-xs text-red-800/80">Este es el mensaje que ve el conductor en la app.</p>
              </div>
            )}
            {!sub.block && !sub.access.enabled && sub.access.message && (
              <div className="rounded-md border border-yellow-200 bg-yellow-50 p-4 text-sm text-yellow-900">
                <p className="font-medium">Mensaje que ve el conductor</p>
                <p className="mt-1 whitespace-pre-wrap">«{sub.access.message}»</p>
              </div>
            )}

            {/* Historial */}
            <div className="space-y-2">
              <p className="text-sm font-medium">Historial de pagos</p>
              {sub.payments.length === 0 ? (
                <p className="text-sm text-muted-foreground">No hay pagos registrados.</p>
              ) : (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-left text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">Mes</th>
                        <th className="px-3 py-2 font-medium">Monto</th>
                        <th className="px-3 py-2 font-medium">Método</th>
                        <th className="px-3 py-2 font-medium">Nota</th>
                        <th className="px-3 py-2 font-medium">Fecha</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sub.payments.map((p) => (
                        <tr key={p.id} className="border-t">
                          <td className="px-3 py-2 capitalize">{formatPeriod(p.period)}</td>
                          <td className="px-3 py-2">{formatCurrency(p.amount)}</td>
                          <td className="px-3 py-2">{PAYMENT_METHOD_LABELS[p.method] ?? p.method}</td>
                          <td className="px-3 py-2 text-muted-foreground">{p.note || '—'}</td>
                          <td className="px-3 py-2 whitespace-nowrap">{formatDateTime(p.createdAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </CardContent>

      {sub && (
        <RecordPaymentDialog
          open={paymentOpen}
          onOpenChange={setPaymentOpen}
          sub={sub}
          isPending={paymentMutation.isPending}
          error={paymentMutation.error ? apiErrorMessage(paymentMutation.error, 'No se pudo registrar el pago.') : null}
          onSubmit={(input) => paymentMutation.mutate(input)}
        />
      )}

      {sub && (
        <BlockDialog
          mode={blockMode}
          onClose={() => setBlockMode(null)}
          current={sub.block}
          isPending={blockMutation.isPending}
          error={blockMutation.error ? apiErrorMessage(blockMutation.error, 'No se pudo guardar el bloqueo.') : null}
          onSubmit={(input) => blockMutation.mutate(input)}
        />
      )}

      <AlertDialog open={unblockOpen} onOpenChange={setUnblockOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Desbloquear al conductor?</AlertDialogTitle>
            <AlertDialogDescription>
              Se quitará el bloqueo administrativo. El conductor podrá usar la app si su suscripción del mes está
              pagada.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={unblockMutation.isPending}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={unblockMutation.isPending}
              onClick={(e) => {
                e.preventDefault();
                unblockMutation.mutate();
              }}
            >
              {unblockMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Desbloquear
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ToastNotice toast={toast} onClose={closeToast} />
    </Card>
  );
}

// ---------- Registrar pago ----------

function RecordPaymentDialog({
  open,
  onOpenChange,
  sub,
  isPending,
  error,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sub: DriverSubscription;
  isPending: boolean;
  error: string | null;
  onSubmit: (input: RecordSubscriptionPaymentInput) => void;
}) {
  const [months, setMonths] = useState('1');
  const [amount, setAmount] = useState(String(sub.monthlyFee));
  const [method, setMethod] = useState<SubscriptionPaymentMethod>('CASH');
  const [note, setNote] = useState('');

  useEffect(() => {
    if (open) {
      setMonths('1');
      setAmount(String(sub.monthlyFee));
      setMethod('CASH');
      setNote('');
    }
  }, [open, sub.monthlyFee]);

  const monthsNum = Number(months);
  const amountNum = Number(amount);
  const amountValid = amount.trim() !== '' && Number.isFinite(amountNum) && amountNum > 0;

  // Mismo cálculo que user-service: desde max(mes actual, paidThrough + 1)
  const coverage = useMemo(() => {
    const next = sub.paidThrough ? addMonths(sub.paidThrough, 1) : sub.currentPeriod;
    const start = next > sub.currentPeriod ? next : sub.currentPeriod;
    return { start, end: addMonths(start, monthsNum - 1) };
  }, [sub.paidThrough, sub.currentPeriod, monthsNum]);

  return (
    <Dialog open={open} onOpenChange={(o) => !isPending && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Registrar pago de suscripción</DialogTitle>
          <DialogDescription>
            El pago cubre los siguientes meses no pagados, a partir del mes actual o del último mes pagado.
          </DialogDescription>
        </DialogHeader>

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!amountValid) return;
            onSubmit({
              months: monthsNum,
              amountPerMonth: Math.round(amountNum * 100) / 100,
              method,
              note: note.trim() || undefined,
            });
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <label className="text-sm font-medium">Meses</label>
              <Select value={months} onValueChange={setMonths}>
                <SelectTrigger aria-label="Meses">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 12 }, (_, i) => String(i + 1)).map((m) => (
                    <SelectItem key={m} value={m}>
                      {m} {m === '1' ? 'mes' : 'meses'}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label htmlFor="sub-amount" className="text-sm font-medium">
                Monto por mes (USD)
              </label>
              <Input
                id="sub-amount"
                type="number"
                min="0.01"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">Método de pago</label>
            <Select value={method} onValueChange={(v) => setMethod(v as SubscriptionPaymentMethod)}>
              <SelectTrigger aria-label="Método de pago">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(PAYMENT_METHOD_LABELS) as SubscriptionPaymentMethod[]).map((m) => (
                  <SelectItem key={m} value={m}>
                    {PAYMENT_METHOD_LABELS[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <label htmlFor="sub-note" className="text-sm font-medium">
              Nota <span className="font-normal text-muted-foreground">(opcional)</span>
            </label>
            <textarea
              id="sub-note"
              rows={2}
              maxLength={NOTE_MAX}
              className={textareaClass}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ej: Pago en oficina, comprobante #123"
            />
          </div>

          <div className="rounded-md bg-muted p-3 text-sm">
            Cubre <span className="font-medium">{formatPeriod(coverage.start)}</span>
            {monthsNum > 1 && (
              <>
                {' '}a <span className="font-medium">{formatPeriod(coverage.end)}</span>
              </>
            )}
            {amountValid && (
              <>
                {' '}· Total <span className="font-medium">{formatCurrency(amountNum * monthsNum)}</span>
              </>
            )}
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={isPending} onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={!amountValid || isPending}>
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Registrar pago
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Bloquear / editar mensaje ----------

const TEMPLATE_VALUES = new Set(Object.values(BLOCK_MESSAGE_TEMPLATES));

function BlockDialog({
  mode,
  onClose,
  current,
  isPending,
  error,
  onSubmit,
}: {
  mode: 'create' | 'edit' | null;
  onClose: () => void;
  current: DriverSubscription['block'];
  isPending: boolean;
  error: string | null;
  onSubmit: (input: BlockDriverInput) => void;
}) {
  const [reason, setReason] = useState<DriverBlockReason>('PAYMENT_PENDING');
  const [message, setMessage] = useState(BLOCK_MESSAGE_TEMPLATES.PAYMENT_PENDING);

  useEffect(() => {
    if (mode === 'edit' && current) {
      setReason(current.reason);
      setMessage(current.message);
    } else if (mode === 'create') {
      setReason('PAYMENT_PENDING');
      setMessage(BLOCK_MESSAGE_TEMPLATES.PAYMENT_PENDING);
    }
  }, [mode, current]);

  const changeReason = (value: DriverBlockReason) => {
    setReason(value);
    // Solo reemplaza el texto si el admin no lo personalizó.
    if (!message.trim() || TEMPLATE_VALUES.has(message)) setMessage(BLOCK_MESSAGE_TEMPLATES[value]);
  };

  const trimmed = message.trim();
  const messageValid = trimmed.length >= MESSAGE_MIN && trimmed.length <= MESSAGE_MAX;

  return (
    <Dialog open={mode !== null} onOpenChange={(o) => !o && !isPending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{mode === 'edit' ? 'Editar bloqueo' : 'Bloquear conductor'}</DialogTitle>
          <DialogDescription>
            El conductor no podrá usar la app mientras esté bloqueado y verá el mensaje que escribas aquí.
          </DialogDescription>
        </DialogHeader>

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (messageValid) onSubmit({ reason, message: trimmed });
          }}
        >
          <div className="space-y-2">
            <label className="text-sm font-medium">Motivo</label>
            <Select value={reason} onValueChange={(v) => changeReason(v as DriverBlockReason)}>
              <SelectTrigger aria-label="Motivo">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BLOCK_REASON_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <label htmlFor="block-message" className="text-sm font-medium">
              Mensaje para el conductor
            </label>
            <textarea
              id="block-message"
              rows={4}
              maxLength={MESSAGE_MAX}
              className={textareaClass}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Escribe el mensaje que verá el conductor en la app"
            />
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>{trimmed.length < MESSAGE_MIN ? `Mínimo ${MESSAGE_MIN} caracteres.` : ' '}</span>
              <span>
                {trimmed.length}/{MESSAGE_MAX}
              </span>
            </div>
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={isPending} onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" variant={mode === 'edit' ? 'default' : 'destructive'} disabled={!messageValid || isPending}>
              {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {mode === 'edit' ? 'Guardar cambios' : 'Bloquear'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
