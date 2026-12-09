import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import type { ColumnDef } from '@tanstack/react-table';
import { Eye, MessageSquare } from 'lucide-react';

import type { SupportTicket, PaginatedResponse, PaginationParams } from '@/types';
import api from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DataTable } from '@/components/data-table/data-table';
import { useDebounce } from '@/hooks/use-debounce';

// ── Status badge helpers ─────────────────────────────────────────────────────

const ticketStatusConfig: Record<
  SupportTicket['status'],
  { label: string; variant: 'warning' | 'default' | 'secondary' }
> = {
  OPEN: { label: 'Abierto', variant: 'warning' },
  IN_REVIEW: { label: 'En revisión', variant: 'default' },
  CLOSED: { label: 'Cerrado', variant: 'secondary' },
};

const priorityConfig: Record<
  SupportTicket['priority'],
  { label: string; className: string }
> = {
  LOW: { label: 'Baja', className: 'bg-gray-100 text-gray-700' },
  MEDIUM: { label: 'Media', className: 'bg-blue-100 text-blue-700' },
  HIGH: { label: 'Alta', className: 'bg-orange-100 text-orange-700' },
  URGENT: { label: 'Urgente', className: 'bg-red-100 text-red-700' },
};

// ── Columns ──────────────────────────────────────────────────────────────────

function useTicketColumns() {
  const navigate = useNavigate();

  const columns: ColumnDef<SupportTicket, unknown>[] = [
    {
      accessorKey: 'id',
      header: 'ID',
      cell: ({ row }) => (
        <span className="font-mono text-xs">{row.original.id.slice(0, 8)}</span>
      ),
    },
    {
      accessorKey: 'userName',
      header: 'Usuario',
      cell: ({ row }) => (
        <span className="flex items-center gap-2">
          {row.original.userName}
          <span
            className={
              row.original.userRole === 'DRIVER'
                ? 'rounded bg-green-100 px-1.5 py-0.5 text-[10px] font-semibold text-green-800'
                : 'rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-800'
            }
          >
            {row.original.userRole === 'DRIVER' ? 'Conductor' : 'Pasajero'}
          </span>
        </span>
      ),
    },
    {
      accessorKey: 'subject',
      header: 'Asunto',
      cell: ({ row }) => (
        <span className="max-w-xs truncate">{row.original.subject}</span>
      ),
    },
    {
      accessorKey: 'status',
      header: 'Estado',
      cell: ({ row }) => {
        const cfg = ticketStatusConfig[row.original.status];
        return <Badge variant={cfg.variant}>{cfg.label}</Badge>;
      },
    },
    {
      accessorKey: 'priority',
      header: 'Prioridad',
      cell: ({ row }) => {
        const cfg = priorityConfig[row.original.priority];
        return (
          <span
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cfg.className}`}
          >
            {cfg.label}
          </span>
        );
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
          onClick={() => navigate(`/support/${row.original.id}`)}
          aria-label="Ver ticket"
        >
          <Eye className="h-4 w-4" />
        </Button>
      ),
    },
  ];

  return columns;
}

// ── Page ─────────────────────────────────────────────────────────────────────

export function SupportListPage() {
  const columns = useTicketColumns();

  const [pagination, setPagination] = useState<PaginationParams>({
    page: 1,
    limit: 20,
  });
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search);

  const { data, isLoading } = useQuery({
    queryKey: ['support', 'tickets', pagination, statusFilter, debouncedSearch],
    queryFn: async () => {
      const params: Record<string, unknown> = {
        page: pagination.page,
        limit: pagination.limit,
        ...(pagination.sortField && {
          sortField: pagination.sortField,
          sortDir: pagination.sortDir,
        }),
        ...(debouncedSearch && { search: debouncedSearch }),
        ...(statusFilter !== 'ALL' && { status: statusFilter }),
      };
      const { data } = await api.get<PaginatedResponse<SupportTicket>>(
        '/support/tickets',
        { params },
      );
      return data;
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Soporte</h1>
          <p className="text-muted-foreground">
            <MessageSquare className="mr-1 inline h-4 w-4" />
            Gestión de tickets de soporte
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-4">
        <div className="space-y-1">
          <label className="text-sm font-medium">Estado</label>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-44">
              <SelectValue placeholder="Todos los estados" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ALL">Todos</SelectItem>
              <SelectItem value="OPEN">Abierto</SelectItem>
              <SelectItem value="IN_REVIEW">En revisión</SelectItem>
              <SelectItem value="CLOSED">Cerrado</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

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
        searchPlaceholder="Buscar tickets..."
      />
    </div>
  );
}
