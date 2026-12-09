import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Car, Loader2 } from 'lucide-react';
import api from '@/lib/api';
import type { PaginatedResponse, Vehicle } from '@/types';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { RequirePermission } from '@/components/ui/require-permission';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const errorText = (e: unknown) => {
  const d = (e as { response?: { data?: { detail?: string; message?: string } } }).response?.data;
  return d?.detail ?? d?.message ?? 'No se pudo asignar el vehículo';
};

/**
 * "Vehículo asignado": the unit the driver works with (catalog
 * vehicles.driver_id). Needed to take routes and to be found for rides; its
 * plate drives pico y placa. One active vehicle per driver.
 */
export function DriverVehicleCard({ driverId }: { driverId: string }) {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const vehicles = useQuery({
    queryKey: ['vehicles-for-assign'],
    queryFn: async () =>
      (await api.get<PaginatedResponse<Vehicle>>('/vehicles', { params: { page: 1, limit: 100 } })).data.data ?? [],
  });

  const list = vehicles.data ?? [];
  const mine = list.filter((v) => v.driverId === driverId);
  const current = mine.find((v) => v.status === 'ACTIVE') ?? mine[0];

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['vehicles-for-assign'] });
    queryClient.invalidateQueries({ queryKey: ['driver', driverId] });
    queryClient.invalidateQueries({ queryKey: ['drivers'] });
  };

  const assign = useMutation({
    mutationFn: async (vehicleId: string) => {
      // One vehicle per driver: release the one they had.
      for (const v of mine) {
        if (v.id !== vehicleId) await api.put(`/vehicles/${v.id}`, { driverId: null });
      }
      await api.put(`/vehicles/${vehicleId}`, { driverId });
    },
    onSuccess: () => {
      setMessage({ ok: true, text: 'Vehículo asignado.' });
      setSelected('');
      refresh();
    },
    onError: (e) => setMessage({ ok: false, text: errorText(e) }),
  });

  const release = useMutation({
    mutationFn: async () => {
      for (const v of mine) await api.put(`/vehicles/${v.id}`, { driverId: null });
    },
    onSuccess: () => {
      setMessage({ ok: true, text: 'Vehículo liberado.' });
      refresh();
    },
    onError: (e) => setMessage({ ok: false, text: errorText(e) }),
  });

  const label = (v: Vehicle) =>
    `${v.plate} · ${[v.brand, v.model].filter(Boolean).join(' ')}${v.capacity ? ` · ${v.capacity} pasajeros` : ''}`;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Car className="h-4 w-4" />
          Vehículo asignado
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {vehicles.isLoading ? (
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        ) : current ? (
          <p>
            <span className="font-medium">{label(current)}</span>
            {current.status !== 'ACTIVE' && (
              <span className="ml-2 text-destructive">(vehículo {current.status === 'MAINTENANCE' ? 'en mantenimiento' : 'inactivo'})</span>
            )}
          </p>
        ) : (
          <p className="text-muted-foreground">
            Sin vehículo. Sin él no puede tomar rutas ni recibir carreras.
          </p>
        )}

        <RequirePermission action="drivers.vehicle">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={selected} onValueChange={setSelected}>
              <SelectTrigger className="w-[320px]">
                <SelectValue placeholder={current ? 'Cambiar por otro vehículo' : 'Elige un vehículo'} />
              </SelectTrigger>
              <SelectContent>
                {list
                  .filter((v) => v.id !== current?.id)
                  .map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {label(v)}
                      {v.driverId ? ' (tiene conductor)' : ''}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
            <Button
              size="sm"
              disabled={!selected || assign.isPending}
              onClick={() => {
                const v = list.find((x) => x.id === selected);
                if (v?.driverId && !window.confirm(`${v.plate} ya tiene otro conductor. ¿Asignarlo a este conductor?`)) return;
                setMessage(null);
                assign.mutate(selected);
              }}
            >
              {assign.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Asignar
            </Button>
            {current && (
              <Button size="sm" variant="outline" disabled={release.isPending} onClick={() => release.mutate()}>
                Quitar vehículo
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            ¿No está en la lista? Créalo en Vehículos y vuelve aquí para asignarlo.
          </p>
        </RequirePermission>
        {message && <p className={message.ok ? 'text-green-700' : 'text-destructive'}>{message.text}</p>}
      </CardContent>
    </Card>
  );
}
