import { useQuery } from '@tanstack/react-query';
import api from '@/lib/api';
import type { DriverLocation } from '@/types';
import { MapboxMap } from './mapbox-map';

const statusColor: Record<string, string> = {
  ONLINE: '#22c55e',
  ON_TRIP: '#f97316',
  OFFLINE: '#9ca3af',
};

const statusLabel: Record<string, string> = {
  ONLINE: 'En línea',
  ON_TRIP: 'En viaje',
  OFFLINE: 'Desconectado',
};

export function LiveMapView() {
  const { data: drivers = [] } = useQuery({
    queryKey: ['dashboard', 'driver-locations'],
    queryFn: async () => {
      const res = await api.get<DriverLocation[]>('/dashboard/drivers/locations');
      return res.data;
    },
    refetchInterval: 5_000,
  });

  const markers = drivers.map((d) => ({
    id: d.driverId,
    lng: d.lng,
    lat: d.lat,
    color: statusColor[d.status] ?? '#9ca3af',
    popup: `
      <div class="text-xs">
        <p class="font-bold">${d.vehiclePlate}</p>
        <p>${d.driverName}</p>
        <p style="color:${statusColor[d.status]}">${statusLabel[d.status] ?? d.status}</p>
      </div>
    `,
  }));

  return (
    <div className="h-[400px] rounded-lg border overflow-hidden">
      <MapboxMap markers={markers} zoom={13} />
    </div>
  );
}
