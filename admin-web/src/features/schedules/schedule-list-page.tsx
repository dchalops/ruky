import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2, Loader2, CalendarDays } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import api from '@/lib/api';
import type { Schedule } from '@/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { ScheduleExceptionsModal } from './schedule-exceptions-modal';

/* ---------- Constants ---------- */

const DAY_OPTIONS = [
  { value: 'MONDAY', label: 'Lunes', num: 1 },
  { value: 'TUESDAY', label: 'Martes', num: 2 },
  { value: 'WEDNESDAY', label: 'Miercoles', num: 3 },
  { value: 'THURSDAY', label: 'Jueves', num: 4 },
  { value: 'FRIDAY', label: 'Viernes', num: 5 },
  { value: 'SATURDAY', label: 'Sabado', num: 6 },
  { value: 'SUNDAY', label: 'Domingo', num: 7 },
];

/* ---------- Create form schema ---------- */

const createSchema = z.object({
  dayOfWeek: z.string().min(1, 'Seleccione un dia'),
  departureTime: z.string().min(1, 'Hora de salida requerida'),
  arrivalTime: z.string().min(1, 'Hora de llegada requerida'),
  capacity: z.coerce.number().min(1).max(50).optional(),
});

type CreateFormData = z.infer<typeof createSchema>;

/* ---------- Component ---------- */

export function ScheduleListPage() {
  const queryClient = useQueryClient();
  const [selectedRouteId, setSelectedRouteId] = useState<string>('');
  const [createOpen, setCreateOpen] = useState(false);
  const [exceptionSchedule, setExceptionSchedule] = useState<Schedule | null>(null);

  // Fetch routes for selector
  const { data: routesData } = useQuery<{ data: { id: string; name: string }[] }>({
    queryKey: ['routes-all'],
    queryFn: async () => {
      const { data } = await api.get('/routes', { params: { page: 1, perPage: 100 } });
      return data;
    },
  });

  const routes = routesData?.data ?? [];

  // Fetch schedules for selected route
  const { data: schedules, isLoading } = useQuery<any[]>({
    queryKey: ['route-schedules', selectedRouteId],
    queryFn: async () => {
      const { data } = await api.get(`/routes/${selectedRouteId}/schedules`);
      return Array.isArray(data) ? data : data?.data ?? [];
    },
    enabled: !!selectedRouteId,
  });

  // Create schedule
  const createForm = useForm<CreateFormData>({
    resolver: zodResolver(createSchema),
    defaultValues: { capacity: 4 },
  });

  const createMutation = useMutation({
    mutationFn: async (values: CreateFormData) => {
      const { data } = await api.post(`/routes/${selectedRouteId}/schedules`, values);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['route-schedules', selectedRouteId] });
      createForm.reset({ capacity: 4 });
      setCreateOpen(false);
    },
  });

  // Delete schedule
  const deleteMutation = useMutation({
    mutationFn: async (scheduleId: string) => {
      await api.delete(`/schedules/${scheduleId}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['route-schedules', selectedRouteId] });
    },
  });

  // Group schedules by day
  const grouped: Record<string, any[]> = {};
  (schedules ?? []).forEach((s) => {
    const key = s.dayOfWeek;
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(s);
  });

  // Sort each group by departure time
  Object.values(grouped).forEach((arr) =>
    arr.sort((a: any, b: any) => (a.departureTime ?? '').localeCompare(b.departureTime ?? '')),
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Horarios</h1>
          <p className="text-muted-foreground">Gestiona los horarios de salida por ruta.</p>
        </div>
      </div>

      {/* Route selector */}
      <div className="flex items-center gap-4">
        <label className="text-sm font-medium">Ruta:</label>
        <Select value={selectedRouteId} onValueChange={setSelectedRouteId}>
          <SelectTrigger className="w-80">
            <SelectValue placeholder="Seleccionar ruta..." />
          </SelectTrigger>
          <SelectContent>
            {routes.map((r) => (
              <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        {selectedRouteId && (
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />
            Nuevo Horario
          </Button>
        )}
      </div>

      {/* Content */}
      {!selectedRouteId ? (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground">
          <CalendarDays className="h-12 w-12 mb-4" />
          <p>Seleccione una ruta para ver sus horarios.</p>
        </div>
      ) : isLoading ? (
        <div className="flex items-center justify-center py-24">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : (schedules ?? []).length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground">
          <CalendarDays className="h-12 w-12 mb-4" />
          <p>No hay horarios para esta ruta.</p>
          <Button className="mt-4" onClick={() => setCreateOpen(true)}>
            <Plus className="mr-2 h-4 w-4" />
            Crear primer horario
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {DAY_OPTIONS.map((day) => {
            const daySchedules = grouped[day.value] ?? grouped[day.num] ?? [];
            if (daySchedules.length === 0) return null;
            return (
              <Card key={day.value}>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">{day.label}</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    {daySchedules.map((s: any) => (
                      <div
                        key={s.id}
                        className="flex items-center justify-between rounded-md border px-3 py-2 text-sm"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-medium">{s.departureTime}</span>
                          <span className="text-muted-foreground">→ {s.arrivalTime}</span>
                          <Badge variant="outline">{s.capacity ?? 4} asientos</Badge>
                          {s.active === false && (
                            <Badge variant="secondary">Inactivo</Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            title="Agregar excepcion"
                            onClick={() => setExceptionSchedule(s)}
                          >
                            <CalendarDays className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-destructive"
                            title="Eliminar"
                            disabled={deleteMutation.isPending}
                            onClick={() => {
                              if (window.confirm('Eliminar este horario?')) {
                                deleteMutation.mutate(s.id);
                              }
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nuevo Horario</DialogTitle>
            <DialogDescription>Agregar un horario de salida para esta ruta.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={createForm.handleSubmit((v) => createMutation.mutate(v))}
            className="space-y-4"
          >
            <div className="space-y-2">
              <label className="text-sm font-medium">Dia de la semana</label>
              <Select
                value={createForm.watch('dayOfWeek')}
                onValueChange={(val) => createForm.setValue('dayOfWeek', val, { shouldValidate: true })}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Seleccionar dia..." />
                </SelectTrigger>
                <SelectContent>
                  {DAY_OPTIONS.map((d) => (
                    <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {createForm.formState.errors.dayOfWeek && (
                <p className="text-xs text-destructive">{createForm.formState.errors.dayOfWeek.message}</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label htmlFor="create-departure" className="text-sm font-medium">Hora de salida</label>
                <Input id="create-departure" type="time" {...createForm.register('departureTime')} />
                {createForm.formState.errors.departureTime && (
                  <p className="text-xs text-destructive">{createForm.formState.errors.departureTime.message}</p>
                )}
              </div>
              <div className="space-y-2">
                <label htmlFor="create-arrival" className="text-sm font-medium">Hora de llegada</label>
                <Input id="create-arrival" type="time" {...createForm.register('arrivalTime')} />
                {createForm.formState.errors.arrivalTime && (
                  <p className="text-xs text-destructive">{createForm.formState.errors.arrivalTime.message}</p>
                )}
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="create-capacity" className="text-sm font-medium">Capacidad (asientos)</label>
              <Input id="create-capacity" type="number" {...createForm.register('capacity')} />
              {createForm.formState.errors.capacity && (
                <p className="text-xs text-destructive">{createForm.formState.errors.capacity.message}</p>
              )}
            </div>

            {createMutation.isError && (
              <div className="rounded-md border border-destructive bg-destructive/10 p-3 text-sm text-destructive">
                {(createMutation.error as any)?.response?.data?.message ?? 'Error al crear horario'}
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Creando...
                  </>
                ) : (
                  'Crear Horario'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Exception modal */}
      <ScheduleExceptionsModal
        open={!!exceptionSchedule}
        onOpenChange={(open) => { if (!open) setExceptionSchedule(null); }}
        schedule={exceptionSchedule}
      />
    </div>
  );
}
