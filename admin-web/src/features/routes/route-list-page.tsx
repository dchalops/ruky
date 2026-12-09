import { useState, useMemo, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { type ColumnDef } from '@tanstack/react-table';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import api from '@/lib/api';
import { useDebounce } from '@/hooks/use-debounce';
import type { AppRoute, PaginatedResponse } from '@/types';
import { DataTable } from '@/components/data-table/data-table';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

const STATUS_BADGE_MAP: Record<
  AppRoute['status'],
  { label: string; variant: 'success' | 'destructive' | 'warning' }
> = {
  ACTIVE: { label: 'Activa', variant: 'success' },
  INACTIVE: { label: 'Inactiva', variant: 'destructive' },
  DRAFT: { label: 'Borrador', variant: 'warning' },
};

export default function RouteListPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [sortField, setSortField] = useState<string | undefined>();
  const [sortDir, setSortDir] = useState<'asc' | 'desc' | undefined>();
  const [deleteTarget, setDeleteTarget] = useState<AppRoute | null>(null);

  const debouncedSearch = useDebounce(search, 400);
  const limit = 10;

  const { data, isLoading } = useQuery({
    queryKey: ['routes', page, limit, debouncedSearch, sortField, sortDir],
    queryFn: async () => {
      const params: Record<string, unknown> = { page, perPage: limit };
      if (debouncedSearch) params.search = debouncedSearch;
      if (sortField) params.sortField = sortField;
      if (sortDir) params.sortDir = sortDir;
      const res = await api.get<PaginatedResponse<AppRoute>>('/routes', {
        params,
      });
      return res.data;
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.delete(`/routes/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['routes'] });
      setDeleteTarget(null);
    },
  });

  const handleSort = useCallback((field: string, dir: 'asc' | 'desc') => {
    setSortField(field);
    setSortDir(dir);
    setPage(1);
  }, []);

  const handleFilter = useCallback((value: string) => {
    setSearch(value);
    setPage(1);
  }, []);

  const columns = useMemo<ColumnDef<AppRoute, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Nombre',
        enableSorting: true,
        cell: ({ row }) => (
          <div>
            <p className="font-medium">{row.original.name}</p>
            <p className="text-xs text-muted-foreground">
              {row.original.shortName}
            </p>
          </div>
        ),
      },
      {
        id: 'route',
        header: 'Origen / Destino',
        enableSorting: false,
        cell: ({ row }) => {
          const stops = row.original.stops;
          if (!stops || stops.length < 2) return <span className="text-muted-foreground">--</span>;
          const origin = stops[0];
          const destination = stops[stops.length - 1];
          return (
            <span className="text-sm">
              {origin.name}
              <span className="mx-1 text-muted-foreground">&rarr;</span>
              {destination.name}
            </span>
          );
        },
      },
      {
        id: 'stopsCount',
        header: 'Paradas',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="tabular-nums">{row.original.stops?.length ?? 0}</span>
        ),
      },
      {
        accessorKey: 'schedulesCount',
        header: 'Horarios',
        enableSorting: true,
        cell: ({ row }) => (
          <span className="tabular-nums">{row.original.schedulesCount}</span>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Estado',
        enableSorting: true,
        cell: ({ row }) => {
          const cfg = STATUS_BADGE_MAP[row.original.status];
          return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
        },
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex items-center justify-end gap-1">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => navigate(`/routes/${row.original.id}/edit`)}
              aria-label={`Editar ${row.original.name}`}
            >
              <Pencil className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setDeleteTarget(row.original)}
              aria-label={`Eliminar ${row.original.name}`}
            >
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          </div>
        ),
      },
    ],
    [navigate],
  );

  return (
    <>
      <Card>
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle>Rutas</CardTitle>
            <CardDescription>
              Gestiona las rutas de transporte y sus paradas
            </CardDescription>
          </div>
          <Button onClick={() => navigate('/routes/create')}>
            <Plus className="mr-2 h-4 w-4" />
            Nueva ruta
          </Button>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={columns}
            data={data?.data ?? []}
            totalPages={data?.totalPages ?? 1}
            currentPage={page}
            onPageChange={setPage}
            onSort={handleSort}
            onFilter={handleFilter}
            isLoading={isLoading}
            searchPlaceholder="Buscar rutas..."
          />
        </CardContent>
      </Card>

      {/* Delete confirmation dialog */}
      <Dialog
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Eliminar ruta</DialogTitle>
            <DialogDescription>
              Esta accion eliminara permanentemente la ruta{' '}
              <strong>{deleteTarget?.name}</strong> y todos sus horarios
              asociados. Esta accion no se puede deshacer.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={deleteMutation.isPending}
            >
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (deleteTarget) deleteMutation.mutate(deleteTarget.id);
              }}
              disabled={deleteMutation.isPending}
            >
              {deleteMutation.isPending ? 'Eliminando...' : 'Eliminar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
