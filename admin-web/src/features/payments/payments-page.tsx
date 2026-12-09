import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  CreditCard,
  Eye,
  Loader2,
  RotateCcw,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  FileText,
  ExternalLink,
} from 'lucide-react';

import type { PaginatedResponse, PaginationParams } from '@/types';
import api from '@/lib/api';
import { formatCurrency, formatDateTime } from '@/lib/utils';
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
import { DataTable } from '@/components/data-table/data-table';
import { useDebounce } from '@/hooks/use-debounce';

// ── Types ────────────────────────────────────────────────────────────────────

interface Payment {
  id: string;
  /** Shared-route booking; null for private rides (dispatchRequestId). */
  bookingId: string | null;
  dispatchRequestId?: string | null;
  amount: number;
  method: string;
  status: 'PENDING' | 'REVIEW' | 'COMPLETED' | 'REFUNDED' | 'FAILED';
  createdAt: string;
  refundedAt?: string;
  refundReason?: string;
  /** Bank transfer: number typed by the passenger and signed receipt link. */
  transferReference?: string | null;
  receiptUrl?: string | null;
  receiptType?: 'image' | 'pdf' | null;
  reviewedAt?: string | null;
  rejectionReason?: string | null;
  manualRefundDue?: number | null;
}

// ── Status config ────────────────────────────────────────────────────────────

const paymentStatusConfig: Record<
  Payment['status'],
  { label: string; variant: 'warning' | 'success' | 'secondary' | 'destructive' }
> = {
  PENDING: { label: 'Pendiente', variant: 'warning' },
  REVIEW: { label: 'Por verificar', variant: 'warning' },
  COMPLETED: { label: 'Completado', variant: 'success' },
  REFUNDED: { label: 'Reembolsado', variant: 'secondary' },
  FAILED: { label: 'Fallido', variant: 'destructive' },
};

/** What the payment belongs to: a route booking or a private ride. */
function paymentReference(p: Payment): { label: string; id: string | null } {
  if (p.bookingId) return { label: 'Reserva', id: p.bookingId };
  if (p.dispatchRequestId) return { label: 'Carrera', id: p.dispatchRequestId };
  return { label: '—', id: null };
}

const METHOD_LABELS: Record<string, string> = {
  CASH: 'Efectivo',
  CARD: 'Tarjeta',
  TRANSFER: 'Transferencia',
};

function methodLabel(method: string): string {
  return METHOD_LABELS[method] ?? method;
}

function statusConfig(status: string) {
  return (
    paymentStatusConfig[status as Payment['status']] ?? {
      label: status,
      variant: 'secondary' as const,
    }
  );
}

// ── Columns ──────────────────────────────────────────────────────────────────

function usePaymentColumns(onViewDetail: (payment: Payment) => void) {
  const columns: ColumnDef<Payment, unknown>[] = [
    {
      accessorKey: 'id',
      header: 'ID',
      cell: ({ row }) => (
        <span className="font-mono text-xs">{row.original.id.slice(0, 8)}</span>
      ),
    },
    {
      accessorKey: 'bookingId',
      header: 'Reserva / carrera',
      cell: ({ row }) => {
        const ref = paymentReference(row.original);
        return ref.id ? (
          <span className="text-xs">
            <span className="text-muted-foreground">{ref.label} </span>
            <span className="font-mono">{ref.id.slice(0, 8)}</span>
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        );
      },
    },
    {
      accessorKey: 'amount',
      header: 'Monto',
      cell: ({ row }) => formatCurrency(row.original.amount),
    },
    {
      accessorKey: 'method',
      header: 'Método',
      cell: ({ row }) => methodLabel(row.original.method),
    },
    {
      accessorKey: 'status',
      header: 'Estado',
      cell: ({ row }) => {
        const cfg = statusConfig(row.original.status);
        return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
      },
    },
    {
      accessorKey: 'createdAt',
      header: 'Fecha',
      cell: ({ row }) => formatDateTime(row.original.createdAt),
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onViewDetail(row.original)}
          aria-label="Ver detalle"
        >
          <Eye className="h-4 w-4" />
        </Button>
      ),
    },
  ];

  return columns;
}

// ── Filters ──────────────────────────────────────────────────────────────────

interface PaymentFilters {
  status: string;
  from: string;
  to: string;
}

// ── Page ─────────────────────────────────────────────────────────────────────

export function PaymentsPage() {
  const queryClient = useQueryClient();

  // Pagination
  const [pagination, setPagination] = useState<PaginationParams>({
    page: 1,
    limit: 20,
  });
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search);

  // Filters
  const [filters, setFilters] = useState<PaymentFilters>({
    status: 'ALL',
    from: '',
    to: '',
  });

  // Detail dialog
  const [selectedPayment, setSelectedPayment] = useState<Payment | null>(null);
  const [showRefundConfirm, setShowRefundConfirm] = useState(false);
  const [showReject, setShowReject] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [reviewError, setReviewError] = useState<string | null>(null);

  const columns = usePaymentColumns(setSelectedPayment);

  // ── Query ──────────────────────────────────────────────────────────────

  const { data, isLoading } = useQuery({
    queryKey: ['payments', pagination, filters, debouncedSearch],
    queryFn: async () => {
      const params: Record<string, unknown> = {
        page: pagination.page,
        limit: pagination.limit,
        ...(pagination.sortField && {
          sortField: pagination.sortField,
          sortDir: pagination.sortDir,
        }),
        ...(debouncedSearch && { search: debouncedSearch }),
        ...(filters.status !== 'ALL' && { status: filters.status }),
        ...(filters.from && { from: filters.from }),
        ...(filters.to && { to: filters.to }),
      };
      const { data } = await api.get<PaginatedResponse<Payment>>('/payments', {
        params,
      });
      return data;
    },
  });

  // ── Refund mutation ────────────────────────────────────────────────────

  const refundMutation = useMutation({
    mutationFn: async (paymentId: string) => {
      await api.post(`/payments/${paymentId}/refund`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      setSelectedPayment(null);
      setShowRefundConfirm(false);
    },
  });

  // ── Bank transfer review ───────────────────────────────────────────────

  const reviewMutation = useMutation({
    mutationFn: async (input: { id: string; action: 'verify' | 'reject'; reason?: string }) => {
      const { data } = await api.post<Payment>(
        `/payments/${input.id}/${input.action}`,
        input.action === 'reject' ? { reason: input.reason } : {},
      );
      return data;
    },
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      setSelectedPayment(updated);
      setShowReject(false);
      setRejectReason('');
      setReviewError(null);
    },
    onError: (error: unknown) => {
      const detail = (error as { response?: { data?: { detail?: string; message?: string } } })
        .response?.data;
      setReviewError(detail?.detail ?? detail?.message ?? 'No se pudo guardar la revisión');
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Pagos</h1>
        <p className="text-muted-foreground">
          <CreditCard className="mr-1 inline h-4 w-4" />
          Gestión de pagos y reembolsos
        </p>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1">
              <label className="text-sm font-medium">Estado</label>
              <Select
                value={filters.status}
                onValueChange={(v) =>
                  setFilters((prev) => ({ ...prev, status: v }))
                }
              >
                <SelectTrigger className="w-44">
                  <SelectValue placeholder="Todos" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">Todos</SelectItem>
                  <SelectItem value="PENDING">Pendiente</SelectItem>
                  <SelectItem value="REVIEW">Transferencias por verificar</SelectItem>
                  <SelectItem value="COMPLETED">Completado</SelectItem>
                  <SelectItem value="REFUNDED">Reembolsado</SelectItem>
                  <SelectItem value="FAILED">Fallido</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label htmlFor="pay-from" className="text-sm font-medium">
                Desde
              </label>
              <Input
                id="pay-from"
                type="date"
                value={filters.from}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, from: e.target.value }))
                }
                className="w-44"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="pay-to" className="text-sm font-medium">
                Hasta
              </label>
              <Input
                id="pay-to"
                type="date"
                value={filters.to}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, to: e.target.value }))
                }
                className="w-44"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Table */}
      <DataTable
        columns={columns}
        data={data?.data ?? []}
        totalPages={data?.totalPages ?? 1}
        currentPage={pagination.page}
        onPageChange={(page) => setPagination((p) => ({ ...p, page }))}
        onSort={(field, dir) =>
          setPagination((p) => ({ ...p, sortField: field, sortDir: dir }))
        }
        onFilter={setSearch}
        isLoading={isLoading}
        searchPlaceholder="Buscar pagos..."
      />

      {/* Detail dialog */}
      <Dialog
        open={!!selectedPayment && !showRefundConfirm && !showReject}
        onOpenChange={(open) => {
          if (!open) {
            setSelectedPayment(null);
            setReviewError(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Detalle del pago</DialogTitle>
            <DialogDescription>
              Pago #{selectedPayment?.id.slice(0, 8)}
            </DialogDescription>
          </DialogHeader>

          {selectedPayment && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-xs text-muted-foreground">ID del Pago</p>
                  <p className="font-mono text-sm">{selectedPayment.id}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">
                    {paymentReference(selectedPayment).label}
                  </p>
                  <p className="font-mono text-sm">
                    {paymentReference(selectedPayment).id ?? '—'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Monto</p>
                  <p className="text-lg font-semibold">
                    {formatCurrency(selectedPayment.amount)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Método</p>
                  <p className="text-sm">{methodLabel(selectedPayment.method)}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Estado</p>
                  <Badge variant={statusConfig(selectedPayment.status).variant}>
                    {statusConfig(selectedPayment.status).label}
                  </Badge>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Fecha</p>
                  <p className="text-sm">
                    {formatDateTime(selectedPayment.createdAt)}
                  </p>
                </div>
                {selectedPayment.method === 'TRANSFER' && (
                  <TransferDetails payment={selectedPayment} />
                )}
                {selectedPayment.refundedAt && (
                  <div className="col-span-2">
                    <p className="text-xs text-muted-foreground">
                      Fecha de reembolso
                    </p>
                    <p className="text-sm">
                      {formatDateTime(selectedPayment.refundedAt)}
                    </p>
                  </div>
                )}
              </div>

              {reviewError && (
                <p className="text-sm text-destructive">{reviewError}</p>
              )}

              <DialogFooter className="gap-2">
                {selectedPayment.status === 'REVIEW' && (
                  <>
                    <Button
                      variant="outline"
                      className="text-destructive"
                      disabled={reviewMutation.isPending}
                      onClick={() => setShowReject(true)}
                    >
                      <XCircle className="mr-2 h-4 w-4" />
                      Rechazar
                    </Button>
                    <Button
                      disabled={reviewMutation.isPending}
                      onClick={() =>
                        reviewMutation.mutate({ id: selectedPayment.id, action: 'verify' })
                      }
                    >
                      {reviewMutation.isPending ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="mr-2 h-4 w-4" />
                      )}
                      Aprobar transferencia
                    </Button>
                  </>
                )}
                {selectedPayment.status === 'COMPLETED' && selectedPayment.method === 'CARD' && (
                  <Button
                    variant="destructive"
                    onClick={() => setShowRefundConfirm(true)}
                  >
                    <RotateCcw className="mr-2 h-4 w-4" />
                    Reembolsar
                  </Button>
                )}
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Reject transfer dialog */}
      <Dialog
        open={showReject}
        onOpenChange={(open) => {
          if (!open) setShowReject(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <XCircle className="h-5 w-5 text-destructive" />
              Rechazar transferencia
            </DialogTitle>
            <DialogDescription>
              La reserva se cancelará, el asiento quedará libre y el pasajero recibirá una
              notificación con este motivo.
            </DialogDescription>
          </DialogHeader>
          <textarea
            className="min-h-[90px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
            placeholder="Ej.: El número de transferencia no aparece en la cuenta"
            maxLength={300}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
          />
          {reviewError && <p className="text-sm text-destructive">{reviewError}</p>}
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setShowReject(false)}
              disabled={reviewMutation.isPending}
            >
              Volver
            </Button>
            <Button
              variant="destructive"
              disabled={reviewMutation.isPending || rejectReason.trim().length < 3}
              onClick={() =>
                selectedPayment &&
                reviewMutation.mutate({
                  id: selectedPayment.id,
                  action: 'reject',
                  reason: rejectReason.trim(),
                })
              }
            >
              {reviewMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Rechazar y cancelar reserva
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Refund confirmation dialog */}
      <Dialog
        open={showRefundConfirm}
        onOpenChange={(open) => {
          if (!open) setShowRefundConfirm(false);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-destructive" />
              Confirmar reembolso
            </DialogTitle>
            <DialogDescription>
              Se procesará un reembolso de{' '}
              <strong>{selectedPayment && formatCurrency(selectedPayment.amount)}</strong>{' '}
              para el pago #{selectedPayment?.id.slice(0, 8)}. Esta acción no se puede
              deshacer.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              variant="outline"
              onClick={() => setShowRefundConfirm(false)}
              disabled={refundMutation.isPending}
            >
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={() =>
                selectedPayment && refundMutation.mutate(selectedPayment.id)
              }
              disabled={refundMutation.isPending}
            >
              {refundMutation.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Procesando...
                </>
              ) : (
                'Confirmar reembolso'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Bank transfer details ────────────────────────────────────────────────────

function TransferDetails({ payment }: { payment: Payment }) {
  return (
    <div className="col-span-2 space-y-3 rounded-lg border bg-muted/40 p-3">
      <div>
        <p className="text-xs text-muted-foreground">N.º de transferencia</p>
        <p className="font-mono text-sm">{payment.transferReference || '— (no lo ingresó)'}</p>
      </div>
      <div>
        <p className="mb-1 text-xs text-muted-foreground">Comprobante</p>
        {!payment.receiptUrl ? (
          <p className="text-sm text-muted-foreground">No subió comprobante</p>
        ) : payment.receiptType === 'pdf' ? (
          <a
            href={payment.receiptUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 text-sm font-medium text-primary hover:underline"
          >
            <FileText className="h-4 w-4" />
            Abrir comprobante (PDF)
            <ExternalLink className="h-3 w-3" />
          </a>
        ) : (
          <a href={payment.receiptUrl} target="_blank" rel="noreferrer" title="Abrir en tamaño completo">
            <img
              src={payment.receiptUrl}
              alt="Comprobante de transferencia"
              className="max-h-64 rounded-md border object-contain"
            />
          </a>
        )}
      </div>
      {payment.reviewedAt && (
        <p className="text-xs text-muted-foreground">
          Revisado el {formatDateTime(payment.reviewedAt)}
          {payment.rejectionReason ? ` · Rechazado: ${payment.rejectionReason}` : ''}
        </p>
      )}
      {payment.manualRefundDue != null && (
        <p className="text-xs font-medium text-amber-600">
          Reserva cancelada: devolver {formatCurrency(payment.manualRefundDue)} por transferencia
          (reembolso manual).
        </p>
      )}
    </div>
  );
}
