import { useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import {
  ArrowLeft,
  Star,
  Loader2,
  ShieldCheck,
  ShieldX,
  UserX,
  UserCheck,
  FileText,
  CheckCircle,
  XCircle,
  ImageIcon,
  Car,
} from 'lucide-react';
import api from '@/lib/api';
import { RequirePermission } from '@/components/ui/require-permission';
import { cn, formatBirthday, formatDate, formatDateTime } from '@/lib/utils';
import type { Driver, DriverDocument, PaginatedResponse, Booking } from '@/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import { DataTable } from '@/components/data-table/data-table';
import { DriverSubscriptionCard } from './driver-subscription-card';
import { DriverVehicleCard } from './driver-vehicle-card';
import { DriverCommissionCard } from '@/features/commissions/driver-commission-card';
import { FaceLoginCard } from '@/components/face-login-card';
import { EmergencyInfoCard } from '@/components/emergency-info-card';

// ---------- Status helpers ----------

const statusConfig: Record<Driver['status'], { label: string; variant: 'success' | 'secondary' | 'destructive' }> = {
  ACTIVE: { label: 'Activo', variant: 'success' },
  SUSPENDED: { label: 'Suspendido', variant: 'destructive' },
  INACTIVE: { label: 'Inactivo', variant: 'secondary' },
};

const kycConfig: Record<Driver['kycStatus'], { label: string; variant: 'warning' | 'success' | 'destructive' }> = {
  PENDING: { label: 'Pendiente', variant: 'warning' },
  APPROVED: { label: 'Aprobado', variant: 'success' },
  REJECTED: { label: 'Rechazado', variant: 'destructive' },
};

const docStatusConfig: Record<DriverDocument['status'], { label: string; variant: 'warning' | 'success' | 'destructive' | 'secondary' }> = {
  PENDING: { label: 'Pendiente', variant: 'warning' },
  APPROVED: { label: 'Aprobado', variant: 'success' },
  REJECTED: { label: 'Rechazado', variant: 'destructive' },
  EXPIRED: { label: 'Expirado', variant: 'secondary' },
};

// ---------- Rating stars ----------

function RatingStars({ rating, size = 'md' }: { rating: number; size?: 'sm' | 'md' }) {
  const iconSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-5 w-5';
  return (
    <div className="flex items-center gap-1">
      {Array.from({ length: 5 }).map((_, i) => (
        <Star
          key={i}
          className={cn(iconSize, i < Math.round(rating) ? 'fill-yellow-400 text-yellow-400' : 'text-muted-foreground/30')}
        />
      ))}
      <span className={cn('ml-1 text-muted-foreground', size === 'sm' ? 'text-xs' : 'text-sm font-medium')}>
        {rating.toFixed(1)}
      </span>
    </div>
  );
}

// ---------- Trip history columns ----------

const tripColumns: ColumnDef<Booking, unknown>[] = [
  { accessorKey: 'id', header: 'ID' },
  { accessorKey: 'routeName', header: 'Ruta' },
  { accessorKey: 'clientName', header: 'Cliente' },
  {
    accessorKey: 'createdAt',
    header: 'Fecha',
    cell: ({ row }) => formatDate(row.original.createdAt),
  },
  {
    accessorKey: 'status',
    header: 'Estado',
    cell: ({ row }) => <Badge variant="outline">{row.original.status}</Badge>,
  },
];

// ---------- Component ----------

export function DriverDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [tripPage, setTripPage] = useState(1);
  const [rejectDialogDoc, setRejectDialogDoc] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const tripLimit = 10;

  // ---- Fetch driver ----
  const {
    data: driver,
    isLoading,
    isError,
  } = useQuery<Driver>({
    queryKey: ['driver', id],
    queryFn: async () => {
      const { data } = await api.get(`/drivers/${id}`);
      return data;
    },
    enabled: !!id,
  });

  // ---- Fetch documents ----
  const { data: documents } = useQuery<DriverDocument[]>({
    queryKey: ['driver-documents', id],
    queryFn: async () => {
      try {
        const { data } = await api.get(`/drivers/${id}/documents`);
        return data;
      } catch { return []; }
    },
    enabled: !!id,
  });

  // ---- Fetch trips ----
  const { data: tripsData, isLoading: tripsLoading } = useQuery<PaginatedResponse<Booking>>({
    queryKey: ['driver-trips', id, tripPage, tripLimit],
    queryFn: async () => {
      try {
        const { data } = await api.get(`/drivers/${id}/trips`, {
          params: { page: tripPage, limit: tripLimit },
        });
        return data;
      } catch { return { data: [], total: 0, page: 1, limit: tripLimit, totalPages: 0 }; }
    },
    enabled: !!id,
  });

  // ---- Review document mutation ----
  const reviewDocMutation = useMutation({
    mutationFn: async ({ docId, status, reason }: { docId: string; status: 'APPROVED' | 'REJECTED'; reason?: string }) => {
      const { data } = await api.post(`/drivers/${id}/documents/${docId}/review`, { status, reason });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['driver-documents', id] });
      queryClient.invalidateQueries({ queryKey: ['driver', id] });
      setRejectDialogDoc(null);
      setRejectReason('');
    },
  });

  // ---- Toggle status mutation ----
  const toggleStatusMutation = useMutation({
    mutationFn: async (newStatus: Driver['status']) => {
      const { data } = await api.patch(`/drivers/${id}/status`, { status: newStatus });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['driver', id] });
      queryClient.invalidateQueries({ queryKey: ['drivers'] });
    },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isError || !driver) {
    return (
      <div className="py-24 text-center">
        <p className="text-muted-foreground">No se pudo cargar el conductor.</p>
        <Button variant="outline" className="mt-4" onClick={() => navigate('/drivers')}>
          Volver a conductores
        </Button>
      </div>
    );
  }

  const statusCfg = statusConfig[driver.status] ?? { label: driver.status ?? 'N/A', variant: 'secondary' as const };
  const kycCfg = kycConfig[driver.kycStatus] ?? { label: driver.kycStatus ?? 'N/A', variant: 'secondary' as const };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => navigate('/drivers')} aria-label="Volver">
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold tracking-tight">
            {driver.firstName} {driver.lastName}
          </h1>
          <p className="text-muted-foreground">{driver.phone}</p>
        </div>
        <RequirePermission action="drivers.suspend">
          <div className="flex items-center gap-2">
            {driver.status === 'ACTIVE' ? (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => toggleStatusMutation.mutate('SUSPENDED')}
                disabled={toggleStatusMutation.isPending}
              >
                <UserX className="mr-2 h-4 w-4" />
                Suspender
              </Button>
            ) : (
              <Button
                variant="default"
                size="sm"
                onClick={() => toggleStatusMutation.mutate('ACTIVE')}
                disabled={toggleStatusMutation.isPending}
              >
                <UserCheck className="mr-2 h-4 w-4" />
                Activar
              </Button>
            )}
          </div>
        </RequirePermission>
      </div>

      {/* Info section */}
      <div className="grid gap-6 md:grid-cols-3">
        {/* Main info card */}
        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Informacion del Conductor</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-start gap-6">
              {/* Avatar */}
              <div className="flex-shrink-0">
                {driver.avatarUrl ? (
                  <img
                    src={driver.avatarUrl}
                    alt={`${driver.firstName} ${driver.lastName}`}
                    className="h-20 w-20 rounded-full object-cover"
                  />
                ) : (
                  <div className="flex h-20 w-20 items-center justify-center rounded-full bg-muted text-xl font-bold text-muted-foreground">
                    {driver.firstName.charAt(0)}
                    {driver.lastName.charAt(0)}
                  </div>
                )}
              </div>

              <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-4 text-sm">
                <div>
                  <dt className="font-medium text-muted-foreground">Nombre completo</dt>
                  <dd>
                    {driver.firstName} {driver.lastName}
                  </dd>
                </div>
                <div>
                  <dt className="font-medium text-muted-foreground">Telefono</dt>
                  <dd>{driver.phone}</dd>
                </div>
                <div>
                  <dt className="font-medium text-muted-foreground">Email</dt>
                  <dd>{driver.email ?? 'No registrado'}</dd>
                </div>
                <div>
                  <dt className="font-medium text-muted-foreground">Cumpleaños</dt>
                  <dd>{formatBirthday(driver.birthday) ?? 'No registrado'}</dd>
                </div>
                <div>
                  <dt className="font-medium text-muted-foreground">Total de viajes</dt>
                  <dd>{driver.totalTrips}</dd>
                </div>
                <div>
                  <dt className="font-medium text-muted-foreground">Calificacion</dt>
                  <dd>
                    <RatingStars rating={driver.rating ?? 0} />
                  </dd>
                </div>
                <div>
                  <dt className="font-medium text-muted-foreground">Vehiculo asignado</dt>
                  <dd>
                    {driver.vehiclePlate ? (
                      <Link
                        to={`/vehicles/${driver.vehicleId}`}
                        className="inline-flex items-center gap-1 text-primary hover:underline"
                      >
                        <Car className="h-3.5 w-3.5" />
                        {driver.vehiclePlate}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">Sin asignar</span>
                    )}
                  </dd>
                </div>
              </dl>
            </div>
          </CardContent>
        </Card>

        {/* Side cards */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Estado</CardTitle>
            </CardHeader>
            <CardContent>
              <Badge variant={statusCfg.variant}>{statusCfg.label}</Badge>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">KYC</CardTitle>
            </CardHeader>
            <CardContent className="flex items-center gap-2">
              {driver.kycStatus === 'APPROVED' ? (
                <ShieldCheck className="h-5 w-5 text-green-600" />
              ) : driver.kycStatus === 'REJECTED' ? (
                <ShieldX className="h-5 w-5 text-red-600" />
              ) : null}
              <Badge variant={kycCfg.variant}>{kycCfg.label}</Badge>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Subscription & access */}
      <DriverVehicleCard driverId={driver.id} />

      <DriverSubscriptionCard driverId={driver.id} />

      <DriverCommissionCard driverId={driver.id} />

      {/* Face login (compare with the ID card during KYC) */}
      <EmergencyInfoCard bloodType={driver.bloodType} contacts={driver.emergencyContacts} />

      <FaceLoginCard userId={driver.id} kycHint />

      {/* Documents */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <FileText className="h-4 w-4" />
            Documentos
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!documents || documents.length === 0 ? (
            <p className="text-sm text-muted-foreground">No hay documentos cargados.</p>
          ) : (
            <div className="space-y-4">
              {documents.map((doc) => {
                const docCfg = docStatusConfig[doc.status];
                return (
                  <div
                    key={doc.id}
                    className="flex items-center gap-4 rounded-lg border p-4"
                  >
                    {/* Preview */}
                    <button
                      type="button"
                      className="flex h-16 w-16 flex-shrink-0 items-center justify-center rounded-md bg-muted hover:ring-2 hover:ring-primary"
                      onClick={() => doc.fileUrl && setPreviewUrl(doc.fileUrl)}
                      disabled={!doc.fileUrl}
                      aria-label="Ver imagen del documento"
                    >
                      {doc.fileUrl ? (
                        <img src={doc.fileUrl} alt={doc.type} className="h-full w-full rounded-md object-cover" />
                      ) : (
                        <ImageIcon className="h-6 w-6 text-muted-foreground" />
                      )}
                    </button>

                    {/* Info */}
                    <div className="flex-1 space-y-1">
                      <p className="text-sm font-medium">{doc.type}</p>
                      <div className="flex items-center gap-2">
                        <Badge variant={docCfg.variant}>{docCfg.label}</Badge>
                        {doc.expiresAt && (
                          <span className="text-xs text-muted-foreground">Vence: {formatDate(doc.expiresAt)}</span>
                        )}
                      </div>
                      {doc.rejectionReason && (
                        <p className="text-xs text-destructive">Motivo: {doc.rejectionReason}</p>
                      )}
                      {doc.uploadedAt && (
                        <p className="text-xs text-muted-foreground">Subido: {formatDateTime(doc.uploadedAt)}</p>
                      )}
                    </div>

                    {/* Actions */}
                    {doc.status === 'PENDING' && (
                      <RequirePermission action="drivers.kyc_review">
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-green-700 hover:bg-green-50"
                            onClick={() =>
                              reviewDocMutation.mutate({ docId: doc.id, status: 'APPROVED' })
                            }
                            disabled={reviewDocMutation.isPending}
                          >
                            <CheckCircle className="mr-1 h-4 w-4" />
                            Aprobar
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="text-red-700 hover:bg-red-50"
                            onClick={() => setRejectDialogDoc(doc.id)}
                            disabled={reviewDocMutation.isPending}
                          >
                            <XCircle className="mr-1 h-4 w-4" />
                            Rechazar
                          </Button>
                        </div>
                      </RequirePermission>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Trip history */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Historial de Viajes</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable<Booking>
            columns={tripColumns}
            data={tripsData?.data ?? []}
            totalPages={tripsData?.totalPages ?? 1}
            currentPage={tripPage}
            onPageChange={setTripPage}
            isLoading={tripsLoading}
          />
        </CardContent>
      </Card>

      {/* Document image preview dialog */}
      <Dialog open={!!previewUrl} onOpenChange={() => setPreviewUrl(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Vista previa del documento</DialogTitle>
            <DialogDescription>Imagen del documento cargado por el conductor.</DialogDescription>
          </DialogHeader>
          {previewUrl && (
            <img src={previewUrl} alt="Documento" className="w-full rounded-md object-contain" />
          )}
        </DialogContent>
      </Dialog>

      {/* Reject reason dialog */}
      <Dialog open={!!rejectDialogDoc} onOpenChange={() => { setRejectDialogDoc(null); setRejectReason(''); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rechazar documento</DialogTitle>
            <DialogDescription>Indique el motivo del rechazo.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label htmlFor="reject-reason" className="text-sm font-medium">
              Motivo
            </label>
            <Input
              id="reject-reason"
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Ej: Imagen ilegible..."
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setRejectDialogDoc(null); setRejectReason(''); }}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              disabled={!rejectReason.trim() || reviewDocMutation.isPending}
              onClick={() => {
                if (rejectDialogDoc) {
                  reviewDocMutation.mutate({
                    docId: rejectDialogDoc,
                    status: 'REJECTED',
                    reason: rejectReason.trim(),
                  });
                }
              }}
            >
              {reviewDocMutation.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Enviando...
                </>
              ) : (
                'Rechazar'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
