import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { MapboxMap } from '@/components/map/mapbox-map';
import api from '@/lib/api';
import type { DriverLocation } from '@/types';

const STATUS_COLORS: Record<DriverLocation['status'], string> = {
  ONLINE: '#22c55e',
  ON_TRIP: '#f97316',
  OFFLINE: '#9ca3af',
};

const STATUS_LABELS: Record<DriverLocation['status'], string> = {
  ONLINE: 'En línea',
  ON_TRIP: 'En viaje',
  OFFLINE: 'Desconectado',
};

export function LiveMapView() {
  const { data: drivers = [] } = useQuery<DriverLocation[]>({
    queryKey: ['dashboard', 'drivers', 'locations'],
    queryFn: async () => {
      const res = await api.get<DriverLocation[]>('/dashboard/drivers/locations');
      return res.data;
    },
    refetchInterval: 5_000,
  });

  const markers = useMemo(
    () =>
      drivers.map((driver) => ({
        id: driver.driverId,
        lng: driver.lng,
        lat: driver.lat,
        color: STATUS_COLORS[driver.status],
        popup: `
          <div class="p-1 text-xs leading-relaxed">
            <p class="font-semibold">${driver.driverName}</p>
            <p class="text-gray-600">${driver.vehiclePlate}</p>
            <p>${STATUS_LABELS[driver.status]}</p>
          </div>
        `,
      })),
    [drivers],
  );

  const onlineCount = drivers.filter((d) => d.status === 'ONLINE').length;
  const onTripCount = drivers.filter((d) => d.status === 'ON_TRIP').length;
  const offlineCount = drivers.filter((d) => d.status === 'OFFLINE').length;

  return (
    <Card className="flex flex-col">
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-base font-semibold">Mapa en vivo</CardTitle>
        <div className="flex items-center gap-2">
          <Badge variant="success" className="gap-1">
            <span className="h-2 w-2 rounded-full bg-green-600" />
            {onlineCount}
          </Badge>
          <Badge variant="warning" className="gap-1">
            <span className="h-2 w-2 rounded-full bg-orange-500" />
            {onTripCount}
          </Badge>
          <Badge variant="secondary" className="gap-1">
            <span className="h-2 w-2 rounded-full bg-gray-400" />
            {offlineCount}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="flex-1 p-0">
        <MapboxMap markers={markers} className="h-[400px] w-full rounded-b-lg" />
      </CardContent>
    </Card>
  );
}
