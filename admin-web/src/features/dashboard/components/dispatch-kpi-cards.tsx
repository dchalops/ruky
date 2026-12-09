import { useQuery } from '@tanstack/react-query';
import { Car, Clock, ThumbsUp, XCircle } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import api from '@/lib/api';
import type { DispatchMetrics } from '@/types';

interface KPICardProps {
  title: string;
  value: string;
  icon: React.ReactNode;
  color: string;
}

function KPICard({ title, value, icon, color }: KPICardProps) {
  return (
    <Card className="transition-shadow hover:shadow-md">
      <CardContent className="flex items-center gap-4 p-6">
        <div className={cn('flex h-12 w-12 shrink-0 items-center justify-center rounded-lg', color)}>
          {icon}
        </div>
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{title}</p>
          <p className="truncate text-2xl font-bold">{value}</p>
        </div>
      </CardContent>
    </Card>
  );
}

export function DispatchKPICards() {
  const { data } = useQuery<DispatchMetrics>({
    queryKey: ['dashboard', 'dispatch-metrics'],
    queryFn: async () => {
      const res = await api.get<DispatchMetrics>('/dashboard/dispatch-metrics');
      return res.data;
    },
    refetchInterval: 30_000,
  });

  const activeTrips = data?.activeTrips ?? 0;
  const pickupEta = data?.avgPickupEtaSeconds ?? 0;
  const acceptanceRate = data?.acceptanceRate ?? 0;
  const cancellationRate = data?.cancellationRate ?? 0;

  return (
    <div className="space-y-2">
      <h2 className="text-sm font-medium text-muted-foreground">Viajes privados</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KPICard
          title="Viajes privados activos"
          value={activeTrips.toLocaleString()}
          icon={<Car className="h-6 w-6 text-indigo-600" />}
          color="bg-indigo-100"
        />
        <KPICard
          title="ETA promedio pickup"
          value={`${Math.round(pickupEta / 60)} min`}
          icon={<Clock className="h-6 w-6 text-amber-600" />}
          color="bg-amber-100"
        />
        <KPICard
          title="Tasa de aceptación"
          value={`${(acceptanceRate * 100).toFixed(1)}%`}
          icon={<ThumbsUp className="h-6 w-6 text-green-600" />}
          color="bg-green-100"
        />
        <KPICard
          title="Tasa de cancelación"
          value={`${(cancellationRate * 100).toFixed(1)}%`}
          icon={<XCircle className="h-6 w-6 text-red-600" />}
          color="bg-red-100"
        />
      </div>
    </div>
  );
}
