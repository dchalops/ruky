import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import {
  ArrowLeft,
  Loader2,
  Ban,
  UserCheck,
  Mail,
  Phone,
  Calendar,
  AlertTriangle,
} from 'lucide-react';
import api from '@/lib/api';
import { formatBirthday, formatDate, formatDateTime, formatCurrency } from '@/lib/utils';
import type { Client, PaginatedResponse, Booking } from '@/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { FaceLoginCard } from '@/components/face-login-card';
import { EmergencyInfoCard } from '@/components/emergency-info-card';
import { DataTable } from '@/components/data-table/data-table';

// ---------- Status helpers ----------

const statusConfig: Record<Client['status'], { label: string; variant: 'success' | 'destructive' }> = {
  ACTIVE: { label: 'Activo', variant: 'success' },
  BLOCKED: { label: 'Bloqueado', variant: 'destructive' },
};

const bookingStatusConfig: Record<Booking['status'], { label: string; variant: 'success' | 'secondary' | 'warning' | 'destructive' | 'default' }> = {
  CONFIRMED: { label: 'Confirmada', variant: 'default' },
  BOARDED: { label: 'Abordado', variant: 'warning' },
  COMPLETED: { label: 'Completada', variant: 'success' },
  CANCELLED: { label: 'Cancelada', variant: 'secondary' },
  NO_SHOW: { label: 'No se presento', variant: 'destructive' },
};

// ---------- Report interface ----------

interface ClientReport {
  id: string;
  reason: string;
  reportedBy: string;
  createdAt: string;
}

// ---------- Booking columns ----------

const bookingColumns: ColumnDef<Booking, unknown>[] = [
  {
    accessorKey: 'id',
    header: 'ID',
    cell: ({ row }) => (
      <span className="font-mono text-xs">{row.original.id.slice(0, 8)}</span>
    ),
  },
  { accessorKey: 'routeName', header: 'Ruta' },
  {
    id: 'stops',
    header: 'Recorrido',
    cell: ({ row }) => (
      <span className="text-sm">
        {row.original.boardingStopName} &rarr; {row.original.alightingStopName}
      </span>
    ),
  },
  {
    accessorKey: 'totalAmount',
    header: 'Monto',
    cell: ({ row }) => formatCurrency(row.original.totalAmount),
  },
  {
    accessorKey: 'status',
    header: 'Estado',
    cell: ({ row }) => {
      const cfg = bookingStatusConfig[row.original.status];
      return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
    },
  },
  {
    accessorKey: 'createdAt',
    header: 'Fecha',
    cell: ({ row }) => formatDate(row.original.createdAt),
  },
];

// ---------- Report columns ----------

const reportColumns: ColumnDef<ClientReport, unknown>[] = [
  { accessorKey: 'reason', header: 'Motivo' },
  { accessorKey: 'reportedBy', header: 'Reportado por' },
  {
    accessorKey: 'createdAt',
    header: 'Fecha',
    cell: ({ row }) => formatDateTime(row.original.createdAt),
  },
];

// ---------- Component ----------

export function ClientDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [bookingPage, setBookingPage] = useState(1);
  const [reportPage, setReportPage] = useState(1);
  const bookingLimit = 10;
  const reportLimit = 10;

  // ---- Fetch client ----
  const {
    data: client,
    isLoading,
    isError,
  } = useQuery<Client>({
    queryKey: ['client', id],
    queryFn: async () => {
      const { data } = await api.get(`/clients/${id}`);
      return data;
    },
    enabled: !!id,
  });

  // ---- Fetch bookings ----
  const { data: bookingsData, isLoading: bookingsLoading } = useQuery<PaginatedResponse<Booking>>({
    queryKey: ['client-bookings', id, bookingPage, bookingLimit],
    queryFn: async () => {
      const { data } = await api.get(`/clients/${id}/bookings`, {
        params: { page: bookingPage, limit: bookingLimit },
      });
      return data;
    },
    enabled: !!id,
  });

  // ---- Fetch reports ----
  const { data: reportsData, isLoading: reportsLoading } = useQuery<PaginatedResponse<ClientReport>>({
    queryKey: ['client-reports', id, reportPage, reportLimit],
    queryFn: async () => {
      const { data } = await api.get(`/clients/${id}/reports`, {
        params: { page: reportPage, limit: reportLimit },
      });
      return data;
    },
    enabled: !!id,
  });

  // ---- Block / Unblock mutation ----
  const toggleBlockMutation = useMutation({
    mutationFn: async (newStatus: Client['status']) => {
      const { data } = await api.patch(`/clients/${id}/status`, { status: newStatus });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['client', id] });
      queryClient.invalidateQueries({ queryKey: ['clients'] });
    },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isError || !client) {
    return (
      <div className="py-24 text-center">
        <p className="text-muted-foreground">No se pudo cargar el cliente.</p>
        <Button variant="outline" className="mt-4" onClick={() => navigate('/clients')}>
          Volver a clientes
        </Button>
      </div>
    );
  }

  const statusCfg = statusConfig[client.status];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => navigate('/clients')} aria-label="Volver">
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold tracking-tight">
            {client.firstName} {client.lastName}
          </h1>
          <p className="text-muted-foreground">{client.phone}</p>
        </div>
        <div className="flex items-center gap-2">
          {client.status === 'ACTIVE' ? (
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                if (window.confirm('Esta seguro de bloquear a este cliente?')) {
                  toggleBlockMutation.mutate('BLOCKED');
                }
              }}
              disabled={toggleBlockMutation.isPending}
            >
              <Ban className="mr-2 h-4 w-4" />
              Bloquear
            </Button>
          ) : (
            <Button
              variant="default"
              size="sm"
              onClick={() => toggleBlockMutation.mutate('ACTIVE')}
              disabled={toggleBlockMutation.isPending}
            >
              <UserCheck className="mr-2 h-4 w-4" />
              Desbloquear
            </Button>
          )}
        </div>
      </div>

      {/* Info card */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Informacion del Cliente</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm md:grid-cols-3">
            <div>
              <dt className="font-medium text-muted-foreground">Nombre completo</dt>
              <dd>
                {client.firstName} {client.lastName}
              </dd>
            </div>
            <div>
              <dt className="flex items-center gap-1 font-medium text-muted-foreground">
                <Phone className="h-3.5 w-3.5" />
                Telefono
              </dt>
              <dd>{client.phone}</dd>
            </div>
            <div>
              <dt className="flex items-center gap-1 font-medium text-muted-foreground">
                <Mail className="h-3.5 w-3.5" />
                Email
              </dt>
              <dd>{client.email ?? 'No registrado'}</dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">Cumpleaños</dt>
              <dd>{formatBirthday(client.birthday) ?? 'No registrado'}</dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">Total de reservas</dt>
              <dd className="font-medium">{client.totalBookings}</dd>
            </div>
            <div>
              <dt className="font-medium text-muted-foreground">Estado</dt>
              <dd>
                <Badge variant={statusCfg.variant}>{statusCfg.label}</Badge>
              </dd>
            </div>
            <div>
              <dt className="flex items-center gap-1 font-medium text-muted-foreground">
                <Calendar className="h-3.5 w-3.5" />
                Registrado
              </dt>
              <dd>{formatDate(client.createdAt)}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      {/* Face login */}
      <EmergencyInfoCard bloodType={client.bloodType} contacts={client.emergencyContacts} />

      <FaceLoginCard userId={client.id} />

      {/* Booking history */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Historial de Reservas</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable<Booking>
            columns={bookingColumns}
            data={bookingsData?.data ?? []}
            totalPages={bookingsData?.totalPages ?? 1}
            currentPage={bookingPage}
            onPageChange={setBookingPage}
            isLoading={bookingsLoading}
          />
        </CardContent>
      </Card>

      {/* Reports */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-yellow-600" />
            Reportes contra el cliente
          </CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable<ClientReport>
            columns={reportColumns}
            data={reportsData?.data ?? []}
            totalPages={reportsData?.totalPages ?? 1}
            currentPage={reportPage}
            onPageChange={setReportPage}
            isLoading={reportsLoading}
          />
        </CardContent>
      </Card>
    </div>
  );
}
