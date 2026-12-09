import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, Plus, Car } from 'lucide-react';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import type { Vehicle, PaginatedResponse } from '@/types';
import { DataTable } from '@/components/data-table/data-table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

const statusConfig: Record<Vehicle['status'], { label: string; variant: 'success' | 'secondary' | 'warning' }> = {
  ACTIVE: { label: 'Activo', variant: 'success' },
  INACTIVE: { label: 'Inactivo', variant: 'secondary' },
  MAINTENANCE: { label: 'Mantenimiento', variant: 'warning' },
  PENDING_REVIEW: { label: 'Por revisar (registrado por el conductor)', variant: 'warning' },
  RETIRED: { label: 'Retirado', variant: 'secondary' },
};

const docsColorMap: Record<Vehicle['documentsStatus'], string> = {
  OK: 'bg-green-500',
  PENDING: 'bg-yellow-500',
  EXPIRED: 'bg-red-500',
};

const columns: ColumnDef<Vehicle, unknown>[] = [
  {
    accessorKey: 'plate',
    header: 'Placa',
    cell: ({ row }) => (
      <Link to={`/vehicles/${row.original.id}`} className="font-medium text-primary hover:underline">
        {row.original.plate}
      </Link>
    ),
  },
  {
    id: 'brandModel',
    header: 'Marca / Modelo',
    cell: ({ row }) => (
      <span>
        {row.original.brand} {row.original.model}
      </span>
    ),
  },
  {
    accessorKey: 'categoryName',
    header: 'Categoria',
    cell: ({ row }) => <Badge variant="outline">{row.original.categoryName}</Badge>,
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
    accessorKey: 'documentsStatus',
    header: 'Documentos',
    cell: ({ row }) => (
      <div className="flex items-center gap-2">
        <span
          className={cn('inline-block h-3 w-3 rounded-full', docsColorMap[row.original.documentsStatus] ?? 'bg-gray-400')}
          aria-label={`Documentos: ${row.original.documentsStatus}`}
        />
        <span className="text-xs text-muted-foreground">{row.original.documentsStatus}</span>
      </div>
    ),
  },
  {
    id: 'actions',
    header: 'Acciones',
    cell: ({ row }) => (
      <Link to={`/vehicles/${row.original.id}`}>
        <Button variant="ghost" size="icon" aria-label="Ver detalle">
          <Eye className="h-4 w-4" />
        </Button>
      </Link>
    ),
  },
];

export function VehicleListPage() {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<string | undefined>();
  const [sortDir, setSortDir] = useState<'asc' | 'desc' | undefined>();
  const limit = 20;

  const { data, isLoading } = useQuery<PaginatedResponse<Vehicle>>({
    queryKey: ['vehicles', page, limit, search, sortField, sortDir],
    queryFn: async () => {
      const { data } = await api.get('/vehicles', {
        params: { page, limit, search: search || undefined, sortField, sortDir },
      });
      return data;
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Vehiculos</h1>
          <p className="text-muted-foreground">Gestiona la flota de vehiculos registrados.</p>
        </div>
        <Button onClick={() => navigate('/vehicles/new')}>
          <Plus className="mr-2 h-4 w-4" />
          Nuevo Vehiculo
        </Button>
      </div>

      {data?.total !== undefined && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Car className="h-4 w-4" />
          <span>{data.total} vehiculos en total</span>
        </div>
      )}

      <DataTable<Vehicle>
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
        searchPlaceholder="Buscar por placa, marca o modelo..."
      />
    </div>
  );
}
