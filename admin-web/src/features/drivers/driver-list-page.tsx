import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Link } from 'react-router-dom';
import { Eye, Star, Users } from 'lucide-react';
import api from '@/lib/api';
import type { Driver, PaginatedResponse } from '@/types';
import { DataTable } from '@/components/data-table/data-table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { AccessBadge } from './driver-access';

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

// ---------- Rating stars ----------

function RatingStars({ rating }: { rating: number }) {
  return (
    <div className="flex items-center gap-1">
      {Array.from({ length: 5 }).map((_, i) => (
        <Star
          key={i}
          className={`h-3.5 w-3.5 ${i < Math.round(rating) ? 'fill-yellow-400 text-yellow-400' : 'text-muted-foreground/30'}`}
        />
      ))}
      <span className="ml-1 text-xs text-muted-foreground">{rating.toFixed(1)}</span>
    </div>
  );
}

// ---------- Table columns ----------

const columns: ColumnDef<Driver, unknown>[] = [
  {
    id: 'name',
    header: 'Nombre',
    cell: ({ row }) => (
      <Link to={`/drivers/${row.original.id}`} className="font-medium text-primary hover:underline">
        {row.original.firstName} {row.original.lastName}
      </Link>
    ),
  },
  {
    accessorKey: 'phone',
    header: 'Telefono',
  },
  {
    accessorKey: 'rating',
    header: 'Calificacion',
    cell: ({ row }) => <RatingStars rating={row.original.rating ?? 0} />,
  },
  {
    accessorKey: 'kycStatus',
    header: 'KYC',
    cell: ({ row }) => {
      const cfg = kycConfig[row.original.kycStatus] ?? { label: 'N/A', variant: 'secondary' as const };
      return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
    },
  },
  {
    accessorKey: 'status',
    header: 'Estado',
    cell: ({ row }) => {
      const cfg = statusConfig[row.original.status] ?? { label: row.original.status ?? 'N/A', variant: 'secondary' as const };
      return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
    },
  },
  {
    id: 'access',
    header: 'Acceso',
    cell: ({ row }) => <AccessBadge access={row.original.access} />,
  },
  {
    accessorKey: 'vehiclePlate',
    header: 'Vehiculo',
    cell: ({ row }) =>
      row.original.vehiclePlate ? (
        <span className="font-mono text-xs">{row.original.vehiclePlate}</span>
      ) : (
        <span className="text-xs text-muted-foreground">Sin asignar</span>
      ),
  },
  {
    id: 'actions',
    header: 'Acciones',
    cell: ({ row }) => (
      <Link to={`/drivers/${row.original.id}`}>
        <Button variant="ghost" size="icon" aria-label="Ver detalle">
          <Eye className="h-4 w-4" />
        </Button>
      </Link>
    ),
  },
];

// ---------- Component ----------

export function DriverListPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [kycFilter, setKycFilter] = useState<string>('ALL');
  const [sortField, setSortField] = useState<string | undefined>();
  const [sortDir, setSortDir] = useState<'asc' | 'desc' | undefined>();
  const limit = 20;

  const { data, isLoading } = useQuery<PaginatedResponse<Driver>>({
    queryKey: ['drivers', page, limit, search, statusFilter, kycFilter, sortField, sortDir],
    queryFn: async () => {
      const { data } = await api.get('/drivers', {
        params: {
          page,
          limit,
          search: search || undefined,
          status: statusFilter !== 'ALL' ? statusFilter : undefined,
          kycStatus: kycFilter !== 'ALL' ? kycFilter : undefined,
          sortField,
          sortDir,
        },
      });
      return data;
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Conductores</h1>
        <p className="text-muted-foreground">Gestiona los conductores registrados en la plataforma.</p>
      </div>

      {data?.total !== undefined && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Users className="h-4 w-4" />
          <span>{data.total} conductores en total</span>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-4">
        <div className="w-48">
          <Select value={statusFilter} onValueChange={(val) => { setStatusFilter(val); setPage(1); }}>
            <SelectTrigger>
              <SelectValue placeholder="Estado" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Todos los estados</SelectItem>
              <SelectItem value="ACTIVE">Activo</SelectItem>
              <SelectItem value="SUSPENDED">Suspendido</SelectItem>
              <SelectItem value="INACTIVE">Inactivo</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="w-48">
          <Select value={kycFilter} onValueChange={(val) => { setKycFilter(val); setPage(1); }}>
            <SelectTrigger>
              <SelectValue placeholder="KYC" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Todos los KYC</SelectItem>
              <SelectItem value="PENDING">Pendiente</SelectItem>
              <SelectItem value="APPROVED">Aprobado</SelectItem>
              <SelectItem value="REJECTED">Rechazado</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <DataTable<Driver>
        columns={columns}
        data={data?.data ?? []}
        totalPages={data?.totalPages ?? 1}
        currentPage={page}
        onPageChange={setPage}
        onFilter={(value) => {
          setSearch(value);
          setPage(1);
        }}
        onSort={(field, dir) => {
          setSortField(field);
          setSortDir(dir);
        }}
        isLoading={isLoading}
        searchPlaceholder="Buscar por nombre o telefono..."
      />
    </div>
  );
}
