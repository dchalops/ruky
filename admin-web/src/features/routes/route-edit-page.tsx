import { useState, useCallback, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronLeft,
  ChevronRight,
  Check,
  Loader2,
  Plus,
  Trash2,
  Save,
} from 'lucide-react';
import api from '@/lib/api';
import type {
  AppRoute,
  RouteFormData,
  RouteStop,
  Category,
  Schedule,
  Vehicle,
  Driver,
  PaginatedResponse,
} from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardFooter,
} from '@/components/ui/card';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { RouteEditor } from '@/components/map/route-editor';

/* ---------- Schema ---------- */

const routeBasicSchema = z.object({
  name: z.string().min(3, 'El nombre debe tener al menos 3 caracteres'),
  shortName: z.string().max(10, 'Maximo 10 caracteres').optional().or(z.literal('')),
  description: z.string().optional(),
  categoryId: z.string().min(1, 'Selecciona una categoria'),
  pricePerSeat: z.coerce.number().min(0).optional(),
});

type RouteBasicData = z.infer<typeof routeBasicSchema>;

/* ---------- Schedule row ---------- */

interface ScheduleRow {
  key: string;
  id?: string; // present when loaded from API
  dayOfWeek: number;
  departureTime: string;
  vehicleId: string;
  driverId: string;
}

const DAY_LABELS = [
  'Lunes',
  'Martes',
  'Miercoles',
  'Jueves',
  'Viernes',
  'Sabado',
  'Domingo',
];

function generateRowKey(): string {
  return `row-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

/* ---------- Steps ---------- */

const STEP_LABELS = ['Informacion basica', 'Mapa y paradas', 'Horarios'];

/* ---------- Component ---------- */

export default function RouteEditPage() {
  const { id: routeId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [step, setStep] = useState(0);
  const [polyline, setPolyline] = useState<GeoJSON.LineString | null>(null);
  const [stops, setStops] = useState<RouteStop[]>([]);
  const [scheduleRows, setScheduleRows] = useState<ScheduleRow[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isDataLoaded, setIsDataLoaded] = useState(false);
  const [savedBasicData, setSavedBasicData] = useState<RouteBasicData | null>(null);

  /* ---------- Form ---------- */

  const {
    register,
    handleSubmit,
    formState: { errors },
    setValue,
    watch,
    reset,
  } = useForm<RouteBasicData>({
    resolver: zodResolver(routeBasicSchema),
    defaultValues: {
      name: '',
      shortName: '',
      description: '',
      categoryId: '',
      pricePerSeat: 0,
    },
  });

  const categoryId = watch('categoryId');

  /* ---------- Fetch existing route ---------- */

  const { data: route, isLoading: routeLoading } = useQuery({
    queryKey: ['route', routeId],
    queryFn: async () => {
      const res = await api.get<AppRoute>(`/routes/${routeId}`);
      return res.data;
    },
    enabled: !!routeId,
  });

  const { data: schedules = [] } = useQuery({
    queryKey: ['route-schedules', routeId],
    queryFn: async () => {
      const res = await api.get<Schedule[]>(`/routes/${routeId}/schedules`);
      return res.data;
    },
    enabled: !!routeId,
  });

  /* ---------- Remote data ---------- */

  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => {
      const res = await api.get<Category[]>('/categories');
      return res.data;
    },
  });

  const { data: vehicles = [] } = useQuery({
    queryKey: ['vehicles-active'],
    queryFn: async () => {
      const res = await api.get<Vehicle[] | PaginatedResponse<Vehicle>>('/vehicles', {
        params: { status: 'ACTIVE', limit: 100 },
      });
      return Array.isArray(res.data) ? res.data : res.data.data ?? [];
    },
  });

  const { data: drivers = [] } = useQuery({
    queryKey: ['drivers-active'],
    queryFn: async () => {
      const res = await api.get<Driver[] | PaginatedResponse<Driver>>('/drivers', {
        params: { status: 'ACTIVE', limit: 100 },
      });
      return Array.isArray(res.data) ? res.data : res.data.data ?? [];
    },
  });

  /* ---------- Populate form when route loads ---------- */

  useEffect(() => {
    if (!route || isDataLoaded) return;

    const basicData = {
      name: route.name,
      shortName: (route as any).shortName ?? '',
      description: route.description ?? '',
      categoryId: route.categoryId ?? (route as any).category?.id ?? '',
      pricePerSeat: (route as any).pricePerSeat ?? 0,
    };
    reset(basicData);
    setSavedBasicData(basicData);

    if (route.polyline) setPolyline(route.polyline);
    if (route.stops?.length) setStops(route.stops);

    setIsDataLoaded(true);
  }, [route, isDataLoaded, reset]);

  useEffect(() => {
    if (schedules.length > 0 && scheduleRows.length === 0 && isDataLoaded) {
      setScheduleRows(
        schedules.map((s) => ({
          key: generateRowKey(),
          id: s.id,
          dayOfWeek: s.dayOfWeek,
          departureTime: s.departureTime,
          vehicleId: s.vehicleId ?? '',
          driverId: s.driverId ?? '',
        })),
      );
    }
  }, [schedules, scheduleRows.length, isDataLoaded]);

  /* ---------- Map change handler ---------- */

  const handleMapChange = useCallback(
    (pl: GeoJSON.LineString | null, s: RouteStop[]) => {
      setPolyline(pl);
      setStops(s);
    },
    [],
  );

  /* ---------- Schedule row handlers ---------- */

  const addScheduleRow = useCallback(() => {
    setScheduleRows((prev) => [
      ...prev,
      {
        key: generateRowKey(),
        dayOfWeek: 1,
        departureTime: '06:00',
        vehicleId: '',
        driverId: '',
      },
    ]);
  }, []);

  const removeScheduleRow = useCallback((key: string) => {
    setScheduleRows((prev) => prev.filter((r) => r.key !== key));
  }, []);

  const updateScheduleRow = useCallback(
    (key: string, field: keyof ScheduleRow, value: string | number) => {
      setScheduleRows((prev) =>
        prev.map((r) => (r.key === key ? { ...r, [field]: value } : r)),
      );
    },
    [],
  );

  /* ---------- Sequential save ---------- */

  const performSave = useCallback(
    async (basicData: RouteBasicData) => {
      if (!routeId) return;
      setIsSaving(true);
      setSaveError(null);

      try {
        // Step 1: Update basic route info
        // PUT /routes/:id acepta actualización parcial (UpdateRouteDto)
        const routePayload: Partial<RouteFormData> = {
          name: basicData.name,
          shortName: basicData.shortName,
          description: basicData.description,
          categoryId: basicData.categoryId,
          pricePerSeat: basicData.pricePerSeat,
        };
        await api.put(`/routes/${routeId}`, routePayload);

        // Step 2: Update polyline
        if (polyline) {
          await api.patch(`/routes/${routeId}/polyline`, { polyline });
        }

        // Step 3: Replace stops
        await api.post(`/routes/${routeId}/stops`, {
          stops: stops.map((s) => ({
            name: s.name,
            lat: s.lat,
            lng: s.lng,
            order: s.order,
            geofenceRadiusM: s.geofenceRadiusM,
          })),
        });

        // Step 4: Replace schedules
        const DAY_ENUM = ['', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'] as const;
        if (scheduleRows.length > 0) {
          await api.post(`/routes/${routeId}/schedules/bulk`, {
            schedules: scheduleRows.map((r) => ({
              dayOfWeek: DAY_ENUM[r.dayOfWeek] || 'MONDAY',
              departureTime: r.departureTime,
              vehicleId: r.vehicleId || undefined,
              driverId: r.driverId || undefined,
            })),
          });
        }

        queryClient.invalidateQueries({ queryKey: ['route', routeId] });
        queryClient.invalidateQueries({ queryKey: ['route-schedules', routeId] });
        queryClient.invalidateQueries({ queryKey: ['routes'] });
      } catch (err: any) {
        const msg =
          err?.response?.data?.message ??
          err?.message ??
          'Error al guardar los cambios';
        setSaveError(typeof msg === 'string' ? msg : JSON.stringify(msg));
      } finally {
        setIsSaving(false);
      }
    },
    [routeId, polyline, stops, scheduleRows, queryClient],
  );

  /* ---------- Step navigation ---------- */

  const handleNext = useCallback(() => {
    if (step === 0) {
      handleSubmit((data) => {
        setSavedBasicData(data);
        setStep(1);
      })();
      return;
    }
    if (step < STEP_LABELS.length - 1) {
      setStep((s) => s + 1);
    }
  }, [step, handleSubmit]);

  const handleBack = useCallback(() => {
    if (step > 0) setStep((s) => s - 1);
  }, [step]);

  const handleFinish = useCallback(() => {
    if (savedBasicData) {
      performSave(savedBasicData);
    }
  }, [savedBasicData, performSave]);

  /* ---------- Loading state ---------- */

  if (routeLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!route) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-2">
        <p className="text-muted-foreground">Ruta no encontrada</p>
        <Button variant="outline" onClick={() => navigate('/routes')}>
          Volver a rutas
        </Button>
      </div>
    );
  }

  /* ---------- Render ---------- */

  return (
    <Card className="mx-auto max-w-5xl">
      <CardHeader>
        <div className="flex items-center gap-3">
          <CardTitle>Editar ruta</CardTitle>
          <Badge
            variant={
              route.status === 'ACTIVE'
                ? 'success'
                : route.status === 'DRAFT'
                  ? 'warning'
                  : 'destructive'
            }
          >
            {route.status}
          </Badge>
        </div>
        <CardDescription>
          Modificando: {route.name} ({route.shortName})
        </CardDescription>

        {/* Step indicators */}
        <div className="flex items-center gap-2 pt-2">
          {STEP_LABELS.map((label, i) => (
            <div key={label} className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setStep(i)}
                className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-medium transition-colors ${
                  i < step
                    ? 'bg-green-600 text-white hover:bg-green-700'
                    : i === step
                      ? 'bg-primary text-primary-foreground'
                      : 'bg-muted text-muted-foreground hover:bg-muted/80'
                }`}
              >
                {i < step ? <Check className="h-3.5 w-3.5" /> : i + 1}
              </button>
              <span
                className={`text-sm ${
                  i === step ? 'font-medium' : 'text-muted-foreground'
                }`}
              >
                {label}
              </span>
              {i < STEP_LABELS.length - 1 && (
                <div className="mx-2 h-px w-8 bg-border" />
              )}
            </div>
          ))}
        </div>
      </CardHeader>

      <CardContent className="min-h-[400px]">
        {/* Step 1: Basic info */}
        {step === 0 && (
          <form className="grid gap-4 sm:grid-cols-2" id="route-basic-form">
            <div className="space-y-2 sm:col-span-2">
              <label htmlFor="name" className="text-sm font-medium">
                Nombre de la ruta
              </label>
              <Input
                id="name"
                placeholder="Ej: Quito - Guayaquil"
                {...register('name')}
              />
              {errors.name && (
                <p className="text-xs text-destructive">{errors.name.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="shortName" className="text-sm font-medium">
                Abreviatura
              </label>
              <Input
                id="shortName"
                placeholder="Ej: QUI-GYE"
                {...register('shortName')}
              />
              {errors.shortName && (
                <p className="text-xs text-destructive">
                  {errors.shortName.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="categoryId" className="text-sm font-medium">
                Categoria
              </label>
              <Select
                value={categoryId}
                onValueChange={(val) =>
                  setValue('categoryId', val, { shouldValidate: true })
                }
              >
                <SelectTrigger id="categoryId">
                  <SelectValue placeholder="Seleccionar..." />
                </SelectTrigger>
                <SelectContent>
                  {categories.map((cat) => (
                    <SelectItem key={cat.id} value={cat.id}>
                      {cat.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.categoryId && (
                <p className="text-xs text-destructive">
                  {errors.categoryId.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="pricePerSeat" className="text-sm font-medium">
                Precio por asiento (USD)
              </label>
              <Input
                id="pricePerSeat"
                type="number"
                step="0.01"
                min="0"
                placeholder="0.00"
                {...register('pricePerSeat')}
              />
              {errors.pricePerSeat && (
                <p className="text-xs text-destructive">
                  {errors.pricePerSeat.message}
                </p>
              )}
            </div>

            <div className="space-y-2 sm:col-span-2">
              <label htmlFor="description" className="text-sm font-medium">
                Descripcion (opcional)
              </label>
              <Input
                id="description"
                placeholder="Breve descripcion de la ruta"
                {...register('description')}
              />
            </div>
          </form>
        )}

        {/* Step 2: Route editor */}
        {step === 1 && (
          <div className="min-h-[500px]">
            <RouteEditor
              initialPolyline={polyline ?? undefined}
              initialStops={stops.length > 0 ? stops : undefined}
              onChange={handleMapChange}
            />
          </div>
        )}

        {/* Step 3: Schedules */}
        {step === 2 && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium">
                Horarios de salida ({scheduleRows.length})
              </p>
              <Button variant="outline" size="sm" onClick={addScheduleRow}>
                <Plus className="mr-1 h-4 w-4" />
                Agregar horario
              </Button>
            </div>

            {scheduleRows.length === 0 ? (
              <div className="rounded-md border border-dashed p-8 text-center text-sm text-muted-foreground">
                No hay horarios configurados.
              </div>
            ) : (
              <div className="rounded-md border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50">
                      <th className="px-3 py-2 text-left font-medium">Dia</th>
                      <th className="px-3 py-2 text-left font-medium">Hora de salida</th>
                      <th className="px-3 py-2 text-left font-medium">Vehiculo</th>
                      <th className="px-3 py-2 text-left font-medium">Conductor</th>
                      <th className="w-12 px-3 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {scheduleRows.map((row) => (
                      <tr key={row.key} className="border-b">
                        <td className="px-3 py-2">
                          <Select
                            value={String(row.dayOfWeek)}
                            onValueChange={(v) =>
                              updateScheduleRow(row.key, 'dayOfWeek', Number(v))
                            }
                          >
                            <SelectTrigger className="h-8 w-36">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {DAY_LABELS.map((label, idx) => (
                                <SelectItem key={idx} value={String(idx + 1)}>
                                  {label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                        <td className="px-3 py-2">
                          <Input
                            type="time"
                            value={row.departureTime}
                            onChange={(e) =>
                              updateScheduleRow(
                                row.key,
                                'departureTime',
                                e.target.value,
                              )
                            }
                            className="h-8 w-28"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <Select
                            value={row.vehicleId}
                            onValueChange={(v) =>
                              updateScheduleRow(row.key, 'vehicleId', v)
                            }
                          >
                            <SelectTrigger className="h-8 w-40">
                              <SelectValue placeholder="Seleccionar..." />
                            </SelectTrigger>
                            <SelectContent>
                              {vehicles.map((v) => (
                                <SelectItem key={v.id} value={v.id}>
                                  {v.plate} - {v.brand} {v.model}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                        <td className="px-3 py-2">
                          <Select
                            value={row.driverId}
                            onValueChange={(v) =>
                              updateScheduleRow(row.key, 'driverId', v)
                            }
                          >
                            <SelectTrigger className="h-8 w-44">
                              <SelectValue placeholder="Seleccionar..." />
                            </SelectTrigger>
                            <SelectContent>
                              {drivers.map((d) => (
                                <SelectItem key={d.id} value={d.id}>
                                  {d.firstName} {d.lastName}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                        <td className="px-3 py-2">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            onClick={() => removeScheduleRow(row.key)}
                            aria-label="Eliminar horario"
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {saveError && (
              <div className="rounded-md border border-destructive bg-destructive/10 p-3 text-sm text-destructive">
                {saveError}
              </div>
            )}
          </div>
        )}
      </CardContent>

      <CardFooter className="justify-between">
        <Button
          variant="outline"
          onClick={step === 0 ? () => navigate('/routes') : handleBack}
          disabled={isSaving}
        >
          <ChevronLeft className="mr-1 h-4 w-4" />
          {step === 0 ? 'Volver' : 'Anterior'}
        </Button>

        <div className="flex gap-2">
          {step < STEP_LABELS.length - 1 ? (
            <Button onClick={handleNext}>
              Siguiente
              <ChevronRight className="ml-1 h-4 w-4" />
            </Button>
          ) : (
            <Button
              onClick={handleFinish}
              disabled={isSaving || !savedBasicData}
            >
              {isSaving ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Guardando...
                </>
              ) : (
                <>
                  <Save className="mr-1 h-4 w-4" />
                  Guardar cambios
                </>
              )}
            </Button>
          )}
        </div>
      </CardFooter>
    </Card>
  );
}
