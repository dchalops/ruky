import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { Link } from 'react-router-dom';
import { Eye, Users } from 'lucide-react';
import api from '@/lib/api';
import type { Client, PaginatedResponse } from '@/types';
import { DataTable } from '@/components/data-table/data-table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

// ---------- Status helpers ----------

const statusConfig: Record<Client['status'], { label: string; variant: 'success' | 'destructive' }> = {
  ACTIVE: { label: 'Activo', variant: 'success' },
  BLOCKED: { label: 'Bloqueado', variant: 'destructive' },
};

// ---------- Table columns ----------

const columns: ColumnDef<Client, unknown>[] = [
  {
    id: 'name',
    header: 'Nombre',
    cell: ({ row }) => (
      <Link to={`/clients/${row.original.id}`} className="font-medium text-primary hover:underline">
        {row.original.firstName} {row.original.lastName}
      </Link>
    ),
  },
  {
    accessorKey: 'phone',
    header: 'Telefono',
  },
  {
    accessorKey: 'email',
    header: 'Email',
    cell: ({ row }) => row.original.email ?? <span className="text-muted-foreground">-</span>,
  },
  {
    accessorKey: 'totalBookings',
    header: 'Reservas',
    cell: ({ row }) => (
      <span className="font-medium">{row.original.totalBookings}</span>
    ),
  },
  {
    accessorKey: 'status',
    header: 'Estado',
    cell: ({ row }) => {
      const cfg = statusConfig[row.original.status];
      return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
    },
  },
  {
    id: 'actions',
    header: 'Acciones',
    cell: ({ row }) => (
      <Link to={`/clients/${row.original.id}`}>
        <Button variant="ghost" size="icon" aria-label="Ver detalle">
          <Eye className="h-4 w-4" />
        </Button>
      </Link>
    ),
  },
];

// ---------- Component ----------

export function ClientListPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<string | undefined>();
  const [sortDir, setSortDir] = useState<'asc' | 'desc' | undefined>();
  const limit = 20;

  const { data, isLoading } = useQuery<PaginatedResponse<Client>>({
    queryKey: ['clients', page, limit, search, sortField, sortDir],
    queryFn: async () => {
      const { data } = await api.get('/clients', {
        params: {
          page,
          limit,
          search: search || undefined,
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
        <h1 className="text-2xl font-bold tracking-tight">Clientes</h1>
        <p className="text-muted-foreground">Gestiona los clientes registrados en la plataforma.</p>
      </div>

      {data?.total !== undefined && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Users className="h-4 w-4" />
          <span>{data.total} clientes en total</span>
        </div>
      )}

      <DataTable<Client>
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
        searchPlaceholder="Buscar por nombre, telefono o email..."
      />
    </div>
  );
}
