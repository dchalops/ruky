import { useState, useCallback, useRef, useEffect } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { Download, Loader2, TrendingUp, Users, MapPin, XCircle } from 'lucide-react';
import type { ColumnDef } from '@tanstack/react-table';

import type { RevenueReport, ExportJob } from '@/types';
import api from '@/lib/api';
import { formatCurrency, formatDate } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DataTable } from '@/components/data-table/data-table';

// ── Filters ──────────────────────────────────────────────────────────────────

interface ReportFilters {
  from: string;
  to: string;
  groupBy: 'day' | 'week' | 'month';
}

function getDefaultFilters(): ReportFilters {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - 30);
  return {
    from: from.toISOString().split('T')[0],
    to: to.toISOString().split('T')[0],
    groupBy: 'day',
  };
}

// ── Revenue columns ──────────────────────────────────────────────────────────

const revenueColumns: ColumnDef<RevenueReport, unknown>[] = [
  {
    accessorKey: 'period',
    header: 'Período',
    cell: ({ row }) => formatDate(row.original.period),
  },
  {
    accessorKey: 'revenue',
    header: 'Ingresos',
    cell: ({ row }) => formatCurrency(row.original.revenue),
  },
  {
    accessorKey: 'trips',
    header: 'Viajes',
  },
  {
    accessorKey: 'bookings',
    header: 'Reservas',
  },
  {
    accessorKey: 'cancellations',
    header: 'Cancelaciones',
  },
];

// ── Export hook ───────────────────────────────────────────────────────────────

function useExport(filters: ReportFilters) {
  const [exportJobId, setExportJobId] = useState<string | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [isPolling, setIsPolling] = useState(false);

  const startExport = useMutation({
    mutationFn: async () => {
      const { data } = await api.post<ExportJob>('/reports/export', filters);
      return data;
    },
    onSuccess: (data) => {
      setExportJobId(data.id);
      setIsPolling(true);
    },
  });

  // Poll for export status
  useEffect(() => {
    if (!exportJobId || !isPolling) return;

    pollRef.current = setInterval(async () => {
      try {
        const { data } = await api.get<ExportJob>(`/reports/export/${exportJobId}`);

        if (data.status === 'COMPLETED' && data.downloadUrl) {
          setIsPolling(false);
          setExportJobId(null);
          window.open(data.downloadUrl, '_blank');
        } else if (data.status === 'FAILED') {
          setIsPolling(false);
          setExportJobId(null);
        }
      } catch {
        setIsPolling(false);
        setExportJobId(null);
      }
    }, 2000);

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [exportJobId, isPolling]);

  return {
    startExport: startExport.mutate,
    isExporting: startExport.isPending || isPolling,
  };
}

// ── Revenue Tab ──────────────────────────────────────────────────────────────

function RevenueTab() {
  const [filters, setFilters] = useState<ReportFilters>(getDefaultFilters);

  const { data: reportData, isLoading } = useQuery({
    queryKey: ['reports', 'revenue', filters],
    queryFn: async () => {
      const { data } = await api.get<RevenueReport[]>('/reports/revenue', {
        params: filters,
      });
      return data;
    },
  });

  const { startExport, isExporting } = useExport(filters);

  const handleFilterChange = useCallback(
    (key: keyof ReportFilters, value: string) => {
      setFilters((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const records = reportData ?? [];

  return (
    <div className="space-y-6">
      {/* Filters */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-2">
              <label htmlFor="from" className="text-sm font-medium">
                Desde
              </label>
              <Input
                id="from"
                type="date"
                value={filters.from}
                onChange={(e) => handleFilterChange('from', e.target.value)}
                className="w-44"
              />
            </div>

            <div className="space-y-2">
              <label htmlFor="to" className="text-sm font-medium">
                Hasta
              </label>
              <Input
                id="to"
                type="date"
                value={filters.to}
                onChange={(e) => handleFilterChange('to', e.target.value)}
                className="w-44"
              />
            </div>

            <div className="space-y-2">
              <label className="text-sm font-medium">Agrupar por</label>
              <Select
                value={filters.groupBy}
                onValueChange={(v) => handleFilterChange('groupBy', v)}
              >
                <SelectTrigger className="w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="day">Día</SelectItem>
                  <SelectItem value="week">Semana</SelectItem>
                  <SelectItem value="month">Mes</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <Button
              variant="outline"
              onClick={() => startExport()}
              disabled={isExporting}
            >
              {isExporting ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Download className="mr-2 h-4 w-4" />
              )}
              {isExporting ? 'Exportando...' : 'Exportar'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Chart */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Ingresos en el tiempo</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex h-72 items-center justify-center text-muted-foreground">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              Cargando datos...
            </div>
          ) : records.length === 0 ? (
            <div className="flex h-72 items-center justify-center text-muted-foreground">
              Sin datos para el rango seleccionado
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={320}>
              <LineChart data={records}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis
                  dataKey="period"
                  tickFormatter={(v: string) => formatDate(v)}
                  fontSize={12}
                />
                <YAxis tickFormatter={(v: number) => formatCurrency(v)} fontSize={12} />
                <Tooltip
                  formatter={(value: number) => [formatCurrency(value), 'Ingresos']}
                  labelFormatter={(label: string) => formatDate(label)}
                />
                <Line
                  type="monotone"
                  dataKey="revenue"
                  stroke="#2563eb"
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 5 }}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </CardContent>
      </Card>

      {/* Aggregated data table */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Datos agregados</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable columns={revenueColumns} data={records} isLoading={isLoading} />
        </CardContent>
      </Card>
    </div>
  );
}

// ── Placeholder Tabs ─────────────────────────────────────────────────────────

function DriversTab() {
  return (
    <Card>
      <CardContent className="flex h-64 items-center justify-center pt-6">
        <div className="text-center text-muted-foreground">
          <Users className="mx-auto mb-3 h-10 w-10" />
          <p className="text-lg font-medium">Reporte de Conductores</p>
          <p className="text-sm">En construcción</p>
        </div>
      </CardContent>
    </Card>
  );
}

function RoutesTab() {
  return (
    <Card>
      <CardContent className="flex h-64 items-center justify-center pt-6">
        <div className="text-center text-muted-foreground">
          <MapPin className="mx-auto mb-3 h-10 w-10" />
          <p className="text-lg font-medium">Reporte de Rutas</p>
          <p className="text-sm">En construcción</p>
        </div>
      </CardContent>
    </Card>
  );
}

function CancellationsTab() {
  return (
    <Card>
      <CardContent className="flex h-64 items-center justify-center pt-6">
        <div className="text-center text-muted-foreground">
          <XCircle className="mx-auto mb-3 h-10 w-10" />
          <p className="text-lg font-medium">Reporte de Cancelaciones</p>
          <p className="text-sm">En construcción</p>
        </div>
      </CardContent>
    </Card>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export function ReportsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Reportes</h1>
        <p className="text-muted-foreground">
          Análisis de ingresos, conductores, rutas y cancelaciones
        </p>
      </div>

      <Tabs defaultValue="revenue">
        <TabsList>
          <TabsTrigger value="revenue">
            <TrendingUp className="mr-2 h-4 w-4" />
            Ingresos
          </TabsTrigger>
          <TabsTrigger value="drivers">
            <Users className="mr-2 h-4 w-4" />
            Conductores
          </TabsTrigger>
          <TabsTrigger value="routes">
            <MapPin className="mr-2 h-4 w-4" />
            Rutas
          </TabsTrigger>
          <TabsTrigger value="cancellations">
            <XCircle className="mr-2 h-4 w-4" />
            Cancelaciones
          </TabsTrigger>
        </TabsList>

        <TabsContent value="revenue">
          <RevenueTab />
        </TabsContent>
        <TabsContent value="drivers">
          <DriversTab />
        </TabsContent>
        <TabsContent value="routes">
          <RoutesTab />
        </TabsContent>
        <TabsContent value="cancellations">
          <CancellationsTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
