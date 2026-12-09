import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { type ColumnDef } from '@tanstack/react-table';
import { CalendarDays, Ticket } from 'lucide-react';
import api from '@/lib/api';
import { formatCurrency, formatDate } from '@/lib/utils';
import type { Booking, PaginatedResponse } from '@/types';
import { DataTable } from '@/components/data-table/data-table';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

// ---------- Status helpers ----------

const statusConfig: Record<
  Booking['status'],
  { label: string; variant: 'success' | 'secondary' | 'warning' | 'destructive' | 'default' }
> = {
  CONFIRMED: { label: 'Confirmada', variant: 'default' },
  BOARDED: { label: 'Abordado', variant: 'warning' },
  COMPLETED: { label: 'Completada', variant: 'success' },
  CANCELLED: { label: 'Cancelada', variant: 'secondary' },
  NO_SHOW: { label: 'No se presento', variant: 'destructive' },
};

// ---------- Table columns ----------

const columns: ColumnDef<Booking, unknown>[] = [
  {
    accessorKey: 'id',
    header: 'ID',
    cell: ({ row }) => <span className="font-mono text-xs">{row.original.id.slice(0, 8)}</span>,
  },
  {
    accessorKey: 'routeName',
    header: 'Ruta',
  },
  {
    accessorKey: 'clientName',
    header: 'Cliente',
  },
  {
    id: 'stops',
    header: 'Embarque / Desembarque',
    cell: ({ row }) => (
      <span className="text-sm">
        {row.original.boardingStopName} &rarr; {row.original.alightingStopName}
      </span>
    ),
  },
  {
    accessorKey: 'passengers',
    header: 'Pasajeros',
    cell: ({ row }) => <span className="text-center">{row.original.passengers}</span>,
  },
  {
    accessorKey: 'totalAmount',
    header: 'Monto (USD)',
    cell: ({ row }) => (
      <span className="font-medium">{formatCurrency(row.original.totalAmount)}</span>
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
    accessorKey: 'paymentMethod',
    header: 'Pago',
    cell: ({ row }) => (
      <Badge variant="outline">{row.original.paymentMethod}</Badge>
    ),
  },
  {
    accessorKey: 'createdAt',
    header: 'Fecha',
    cell: ({ row }) => formatDate(row.original.createdAt),
  },
];

// ---------- Component ----------

export function BookingListPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortField, setSortField] = useState<string | undefined>();
  const [sortDir, setSortDir] = useState<'asc' | 'desc' | undefined>();
  const limit = 20;

  const { data, isLoading } = useQuery<PaginatedResponse<Booking>>({
    queryKey: ['bookings', page, limit, search, statusFilter, dateFrom, dateTo, sortField, sortDir],
    queryFn: async () => {
      const { data } = await api.get('/bookings', {
        params: {
          page,
          limit,
          search: search || undefined,
          status: statusFilter !== 'ALL' ? statusFilter : undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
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
        <h1 className="text-2xl font-bold tracking-tight">Reservas</h1>
        <p className="text-muted-foreground">Listado de todas las reservas realizadas en la plataforma.</p>
      </div>

      {data?.total !== undefined && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Ticket className="h-4 w-4" />
          <span>{data.total} reservas en total</span>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="w-52">
          <Select
            value={statusFilter}
            onValueChange={(val) => {
              setStatusFilter(val);
              setPage(1);
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder="Estado" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Todos los estados</SelectItem>
              <SelectItem value="CONFIRMED">Confirmada</SelectItem>
              <SelectItem value="BOARDED">Abordado</SelectItem>
              <SelectItem value="COMPLETED">Completada</SelectItem>
              <SelectItem value="CANCELLED">Cancelada</SelectItem>
              <SelectItem value="NO_SHOW">No se presento</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-1">
          <label className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <CalendarDays className="h-3.5 w-3.5" />
            Desde
          </label>
          <Input
            type="date"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              setPage(1);
            }}
            className="w-40"
          />
        </div>

        <div className="space-y-1">
          <label className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
            <CalendarDays className="h-3.5 w-3.5" />
            Hasta
          </label>
          <Input
            type="date"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              setPage(1);
            }}
            className="w-40"
          />
        </div>
      </div>

      <DataTable<Booking>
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
        searchPlaceholder="Buscar por cliente, ruta o ID..."
      />
    </div>
  );
}
