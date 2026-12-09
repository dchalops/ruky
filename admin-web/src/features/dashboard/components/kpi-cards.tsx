import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Car, DollarSign, MapPin, Users } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { cn, formatCurrency } from '@/lib/utils';
import api from '@/lib/api';
import type { DashboardKPIs } from '@/types';

function useAnimatedNumber(target: number, duration = 800): number {
  const [current, setCurrent] = useState(0);
  const previousRef = useRef(0);

  useEffect(() => {
    const start = previousRef.current;
    const diff = target - start;
    if (diff === 0) return;

    const startTime = performance.now();

    const animate = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      // Ease-out cubic
      const eased = 1 - Math.pow(1 - progress, 3);
      const value = start + diff * eased;
      setCurrent(value);

      if (progress < 1) {
        requestAnimationFrame(animate);
      } else {
        previousRef.current = target;
      }
    };

    requestAnimationFrame(animate);
  }, [target, duration]);

  return current;
}

interface KPICardProps {
  title: string;
  value: number;
  icon: React.ReactNode;
  format?: 'number' | 'currency';
  color: string;
}

function KPICard({ title, value, icon, format = 'number', color }: KPICardProps) {
  const animatedValue = useAnimatedNumber(value);

  const displayValue =
    format === 'currency'
      ? formatCurrency(animatedValue)
      : Math.round(animatedValue).toLocaleString();

  return (
    <Card className="transition-shadow hover:shadow-md">
      <CardContent className="flex items-center gap-4 p-6">
        <div className={cn('flex h-12 w-12 shrink-0 items-center justify-center rounded-lg', color)}>
          {icon}
        </div>
        <div className="min-w-0">
          <p className="text-sm text-muted-foreground">{title}</p>
          <p className="truncate text-2xl font-bold">{displayValue}</p>
        </div>
      </CardContent>
    </Card>
  );
}

export function KPICards() {
  const { data } = useQuery<DashboardKPIs>({
    queryKey: ['dashboard', 'kpis'],
    queryFn: async () => {
      const res = await api.get<DashboardKPIs>('/dashboard/kpis');
      return res.data;
    },
    refetchInterval: 30_000,
  });

  const kpis = data ?? { activeTrips: 0, onlineDrivers: 0, revenueToday: 0, newBookingsToday: 0 };

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <KPICard
        title="Viajes activos"
        value={kpis.activeTrips}
        icon={<MapPin className="h-6 w-6 text-blue-600" />}
        color="bg-blue-100"
      />
      <KPICard
        title="Conductores en línea"
        value={kpis.onlineDrivers}
        icon={<Users className="h-6 w-6 text-green-600" />}
        color="bg-green-100"
      />
      <KPICard
        title="Ingresos hoy"
        value={kpis.revenueToday}
        format="currency"
        icon={<DollarSign className="h-6 w-6 text-emerald-600" />}
        color="bg-emerald-100"
      />
      <KPICard
        title="Reservas nuevas"
        value={kpis.newBookingsToday}
        icon={<Car className="h-6 w-6 text-purple-600" />}
        color="bg-purple-100"
      />
    </div>
  );
}
