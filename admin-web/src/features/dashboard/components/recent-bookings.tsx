import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { ExternalLink } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { DataTable } from '@/components/data-table/data-table';
import { formatCurrency, formatDateTime } from '@/lib/utils';
import api from '@/lib/api';
import type { Booking } from '@/types';

const STATUS_VARIANT: Record<Booking['status'], 'default' | 'success' | 'warning' | 'destructive' | 'secondary'> = {
  CONFIRMED: 'default',
  BOARDED: 'warning',
  COMPLETED: 'success',
  CANCELLED: 'destructive',
  NO_SHOW: 'secondary',
};

const STATUS_LABEL: Record<Booking['status'], string> = {
  CONFIRMED: 'Confirmada',
  BOARDED: 'Abordó',
  COMPLETED: 'Completada',
  CANCELLED: 'Cancelada',
  NO_SHOW: 'No se presentó',
};

const columns: ColumnDef<Booking, unknown>[] = [
  {
    accessorKey: 'id',
    header: 'ID',
    cell: ({ row }) => (
      <Link
        to={`/bookings/${row.original.id}`}
        className="font-mono text-xs text-primary hover:underline"
      >
        {row.original.id.slice(0, 8)}...
      </Link>
    ),
  },
  {
    accessorKey: 'clientName',
    header: 'Cliente',
  },
  {
    accessorKey: 'routeName',
    header: 'Ruta',
    cell: ({ row }) => (
      <span className="max-w-[150px] truncate block">{row.original.routeName}</span>
    ),
  },
  {
    accessorKey: 'passengers',
    header: 'Pasajeros',
    cell: ({ row }) => <span className="tabular-nums">{row.original.passengers}</span>,
  },
  {
    accessorKey: 'totalAmount',
    header: 'Monto',
    cell: ({ row }) => (
      <span className="tabular-nums">{formatCurrency(row.original.totalAmount)}</span>
    ),
  },
  {
    accessorKey: 'status',
    header: 'Estado',
    cell: ({ row }) => (
      <Badge variant={STATUS_VARIANT[row.original.status]}>
        {STATUS_LABEL[row.original.status]}
      </Badge>
    ),
  },
  {
    accessorKey: 'createdAt',
    header: 'Fecha',
    cell: ({ row }) => (
      <span className="text-xs text-muted-foreground whitespace-nowrap">
        {formatDateTime(row.original.createdAt)}
      </span>
    ),
  },
  {
    id: 'actions',
    header: '',
    cell: ({ row }) => (
      <Link
        to={`/bookings/${row.original.id}`}
        className="inline-flex items-center text-muted-foreground hover:text-foreground"
        aria-label={`Ver reserva ${row.original.id}`}
      >
        <ExternalLink className="h-4 w-4" />
      </Link>
    ),
  },
];

export function RecentBookings() {
  const { data, isLoading } = useQuery<Booking[]>({
    queryKey: ['dashboard', 'recent-bookings'],
    queryFn: async () => {
      const res = await api.get<Booking[]>('/dashboard/bookings/recent', {
        params: { limit: 10 },
      });
      return res.data;
    },
    refetchInterval: 30_000,
  });

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="text-base font-semibold">Reservas recientes</CardTitle>
        <Link
          to="/bookings"
          className="text-sm text-primary hover:underline"
        >
          Ver todas
        </Link>
      </CardHeader>
      <CardContent>
        <DataTable
          columns={columns}
          data={data ?? []}
          isLoading={isLoading}
        />
      </CardContent>
    </Card>
  );
}
