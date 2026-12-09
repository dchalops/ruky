import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import api from '@/lib/api';
import { KPICards } from './components/kpi-cards';
import { DispatchKPICards } from './components/dispatch-kpi-cards';
import { LiveMapView } from './components/live-map-view';
import { RecentBookings } from './components/recent-bookings';

interface UrgentAlert {
  id: string;
  message: string;
  severity: 'WARNING' | 'CRITICAL';
  createdAt: string;
}

const REFRESH_INTERVAL = 30_000;

export function DashboardPage() {
  const [secondsUntilRefresh, setSecondsUntilRefresh] = useState(REFRESH_INTERVAL / 1000);

  const { data: alerts = [], refetch: refetchAlerts } = useQuery<UrgentAlert[]>({
    queryKey: ['dashboard', 'alerts'],
    queryFn: async () => {
      const res = await api.get<UrgentAlert[]>('/dashboard/alerts');
      return res.data;
    },
    refetchInterval: REFRESH_INTERVAL,
  });

  // Visual countdown indicator for auto-refresh
  useEffect(() => {
    setSecondsUntilRefresh(REFRESH_INTERVAL / 1000);
    const interval = setInterval(() => {
      setSecondsUntilRefresh((prev) => {
        if (prev <= 1) return REFRESH_INTERVAL / 1000;
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(interval);
  }, []);

  const handleManualRefresh = () => {
    refetchAlerts();
    setSecondsUntilRefresh(REFRESH_INTERVAL / 1000);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted-foreground">Vista general del sistema en tiempo real</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <div className="relative h-4 w-4">
              <svg className="h-4 w-4 -rotate-90" viewBox="0 0 16 16">
                <circle
                  cx="8"
                  cy="8"
                  r="6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  opacity="0.2"
                />
                <circle
                  cx="8"
                  cy="8"
                  r="6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeDasharray={2 * Math.PI * 6}
                  strokeDashoffset={
                    2 * Math.PI * 6 * (1 - secondsUntilRefresh / (REFRESH_INTERVAL / 1000))
                  }
                  strokeLinecap="round"
                  className="transition-[stroke-dashoffset] duration-1000 ease-linear"
                />
              </svg>
            </div>
            <span>{secondsUntilRefresh}s</span>
          </div>
          <Button variant="outline" size="sm" onClick={handleManualRefresh}>
            <RefreshCw className="mr-2 h-4 w-4" />
            Actualizar
          </Button>
        </div>
      </div>

      {/* Alert Banner */}
      {alerts.length > 0 && (
        <div className="space-y-2">
          {alerts.map((alert) => (
            <Card
              key={alert.id}
              className={cn(
                'border-l-4',
                alert.severity === 'CRITICAL'
                  ? 'border-l-destructive bg-destructive/5'
                  : 'border-l-yellow-500 bg-yellow-50',
              )}
            >
              <CardContent className="flex items-center gap-3 py-3">
                <AlertTriangle
                  className={cn(
                    'h-5 w-5 shrink-0',
                    alert.severity === 'CRITICAL' ? 'text-destructive' : 'text-yellow-600',
                  )}
                />
                <p className="text-sm font-medium">{alert.message}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* KPI Cards */}
      <KPICards />

      {/* Dispatch KPI Cards (Private Rides) */}
      <DispatchKPICards />

      {/* Main content grid */}
      <div className="grid gap-6 lg:grid-cols-1">
        {/* Live Map */}
        <LiveMapView />

        {/* Recent Bookings */}
        <RecentBookings />
      </div>
    </div>
  );
}
