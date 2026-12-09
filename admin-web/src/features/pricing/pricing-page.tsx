import { useState, useMemo, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2, Plus, History, DollarSign } from 'lucide-react';
import api from '@/lib/api';
import { formatCurrency, formatDateTime } from '@/lib/utils';
import type { PricingRule, AppRoute } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';

/* ---------- Schema ---------- */

const pricingSchema = z.object({
  baseFare: z.coerce.number().min(0, 'Debe ser mayor o igual a 0'),
  perKmFee: z.coerce.number().min(0, 'Debe ser mayor o igual a 0'),
  multiplier1Pax: z.coerce.number().min(0.01, 'Debe ser mayor a 0'),
  multiplier2Pax: z.coerce.number().min(0.01, 'Debe ser mayor a 0'),
  multiplier3Pax: z.coerce.number().min(0.01, 'Debe ser mayor a 0'),
  multiplier4Pax: z.coerce.number().min(0.01, 'Debe ser mayor a 0'),
  peakHoursStart: z.string().optional(),
  peakHoursEnd: z.string().optional(),
  peakMultiplier: z.coerce.number().min(1, 'Debe ser al menos 1'),
  holidayMultiplier: z.coerce.number().min(1, 'Debe ser al menos 1'),
});

type PricingFormData = z.infer<typeof pricingSchema>;

/* ---------- Preview helper ---------- */

function computeFare(
  baseFare: number,
  perKmFee: number,
  multiplier: number,
  distanceKm: number,
): number {
  return (baseFare + perKmFee * distanceKm) * multiplier;
}

/* ---------- Component ---------- */

export default function PricingPage() {
  const { routeId: paramRouteId } = useParams<{ routeId: string }>();
  const [selectedRouteId, setSelectedRouteId] = useState<string | undefined>(paramRouteId);
  const routeId = selectedRouteId;
  const queryClient = useQueryClient();
  const [tab, setTab] = useState('form');

  /* ---------- Fetch routes list for selector ---------- */

  const { data: routes = [] } = useQuery({
    queryKey: ['routes-all'],
    queryFn: async () => {
      const res = await api.get<{ data?: AppRoute[] }>('/routes', { params: { perPage: 100 } });
      return Array.isArray(res.data) ? res.data : res.data?.data ?? [];
    },
  });

  /* ---------- Fetch route info ---------- */

  const { data: route } = useQuery({
    queryKey: ['route', routeId],
    queryFn: async () => {
      const res = await api.get<AppRoute>(`/routes/${routeId}`);
      return res.data;
    },
    enabled: !!routeId,
  });

  /* ---------- Fetch pricing history ---------- */

  const { data: pricingHistory = [], isLoading: historyLoading } = useQuery({
    queryKey: ['pricing', routeId],
    queryFn: async () => {
      const res = await api.get<PricingRule[]>(
        `/routes/${routeId}/pricing`,
      );
      return res.data;
    },
    enabled: !!routeId,
  });

  const activeRule = pricingHistory.find((r) => r.status === 'ACTIVE');

  /* ---------- Form ---------- */

  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors },
  } = useForm<PricingFormData>({
    resolver: zodResolver(pricingSchema),
    defaultValues: {
      baseFare: activeRule?.baseFare ?? 1.5,
      perKmFee: activeRule?.perKmFee ?? 0.15,
      multiplier1Pax: activeRule?.multiplier1Pax ?? 1,
      multiplier2Pax: activeRule?.multiplier2Pax ?? 0.85,
      multiplier3Pax: activeRule?.multiplier3Pax ?? 0.75,
      multiplier4Pax: activeRule?.multiplier4Pax ?? 0.65,
      peakHoursStart: activeRule?.peakHoursStart ?? '',
      peakHoursEnd: activeRule?.peakHoursEnd ?? '',
      peakMultiplier: activeRule?.peakMultiplier ?? 1.2,
      holidayMultiplier: activeRule?.holidayMultiplier ?? 1.5,
    },
  });

  // The active rule arrives after the first render: load its stored values
  // into the form so what the admin sees is what pricing-service applies.
  useEffect(() => {
    if (!activeRule) return;
    reset({
      baseFare: activeRule.baseFare,
      perKmFee: activeRule.perKmFee,
      multiplier1Pax: activeRule.multiplier1Pax,
      multiplier2Pax: activeRule.multiplier2Pax,
      multiplier3Pax: activeRule.multiplier3Pax,
      multiplier4Pax: activeRule.multiplier4Pax,
      peakHoursStart: activeRule.peakHoursStart ?? '',
      peakHoursEnd: activeRule.peakHoursEnd ?? '',
      peakMultiplier: activeRule.peakMultiplier,
      holidayMultiplier: activeRule.holidayMultiplier,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeRule?.id]);

  const formValues = watch();

  /* ---------- Mutation ---------- */

  const createMutation = useMutation({
    mutationFn: async (data: PricingFormData) => {
      const res = await api.post(`/routes/${routeId}/pricing`, {
        baseFare: data.baseFare,
        perKmFee: data.perKmFee,
        multiplier1Pax: data.multiplier1Pax,
        multiplier2Pax: data.multiplier2Pax,
        multiplier3Pax: data.multiplier3Pax,
        multiplier4Pax: data.multiplier4Pax,
        peakHoursStart: data.peakHoursStart || undefined,
        peakHoursEnd: data.peakHoursEnd || undefined,
        peakMultiplier: data.peakMultiplier,
        holidayMultiplier: data.holidayMultiplier,
      });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pricing', routeId] });
      setTab('history');
    },
  });

  /* ---------- Preview calculations ---------- */

  const SAMPLE_DISTANCE_KM = 25; // representative distance for preview

  const previewRows = useMemo(() => {
    const scenarios = [
      { pax: 1, multiplier: formValues.multiplier1Pax },
      { pax: 2, multiplier: formValues.multiplier2Pax },
      { pax: 3, multiplier: formValues.multiplier3Pax },
      { pax: 4, multiplier: formValues.multiplier4Pax },
    ];

    return scenarios.map((s) => {
      const normalFare = computeFare(
        formValues.baseFare,
        formValues.perKmFee,
        s.multiplier,
        SAMPLE_DISTANCE_KM,
      );
      const peakFare = normalFare * formValues.peakMultiplier;
      const holidayFare = normalFare * formValues.holidayMultiplier;

      return {
        pax: s.pax,
        multiplier: s.multiplier,
        normalFare,
        peakFare,
        holidayFare,
      };
    });
  }, [formValues]);

  /* ---------- Render ---------- */

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <DollarSign className="h-5 w-5" />
            Tarifas
          </CardTitle>
          <CardDescription>
            {route
              ? `Configuracion de precios para ${route.name}`
              : routeId ? 'Cargando ruta...' : 'Selecciona una ruta para configurar tarifas'}
          </CardDescription>
          <div className="mt-2">
            <select
              className="w-full rounded-md border px-3 py-2 text-sm"
              value={routeId ?? ''}
              onChange={(e) => setSelectedRouteId(e.target.value || undefined)}
            >
              <option value="">-- Seleccionar ruta --</option>
              {routes.map((r: AppRoute) => (
                <option key={r.id} value={r.id}>{r.name}</option>
              ))}
            </select>
          </div>
        </CardHeader>
      </Card>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="form">
            <Plus className="mr-1 h-4 w-4" />
            Nueva version
          </TabsTrigger>
          <TabsTrigger value="history">
            <History className="mr-1 h-4 w-4" />
            Historial
          </TabsTrigger>
        </TabsList>

        {/* --- Form tab --- */}
        <TabsContent value="form">
          <Card>
            <CardContent className="pt-6">
              <form
                onSubmit={handleSubmit((data) => createMutation.mutate(data))}
                className="space-y-6"
              >
                {/* Base fields */}
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <label htmlFor="baseFare" className="text-sm font-medium">
                      Tarifa base (USD)
                    </label>
                    <Input
                      id="baseFare"
                      type="number"
                      step="0.01"
                      min="0"
                      {...register('baseFare')}
                    />
                    {errors.baseFare && (
                      <p className="text-xs text-destructive">
                        {errors.baseFare.message}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    <label htmlFor="perKmFee" className="text-sm font-medium">
                      Tarifa por km (USD)
                    </label>
                    <Input
                      id="perKmFee"
                      type="number"
                      step="0.01"
                      min="0"
                      {...register('perKmFee')}
                    />
                    {errors.perKmFee && (
                      <p className="text-xs text-destructive">
                        {errors.perKmFee.message}
                      </p>
                    )}
                  </div>
                </div>

                {/* Multiplier fields */}
                <div>
                  <p className="text-sm font-medium">
                    Multiplicadores por pasajero
                  </p>
                  <p className="mb-2 text-xs text-muted-foreground">
                    Según los pasajeros esperados en el viaje (4 = 4 o más). No aplican a rutas con precio por asiento fijo.
                  </p>
                  <div className="grid grid-cols-4 gap-3">
                    {([1, 2, 3, 4] as const).map((n) => {
                      const fieldName = `multiplier${n}Pax` as keyof PricingFormData;
                      return (
                        <div key={n} className="space-y-1">
                          <label
                            htmlFor={fieldName}
                            className="text-xs text-muted-foreground"
                          >
                            {n} pax
                          </label>
                          <Input
                            id={fieldName}
                            type="number"
                            step="0.01"
                            min="0"
                            {...register(fieldName)}
                          />
                          {errors[fieldName] && (
                            <p className="text-xs text-destructive">
                              {(errors[fieldName] as any)?.message}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Peak hours */}
                <div>
                  <p className="mb-2 text-sm font-medium">
                    Horario pico
                  </p>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <div className="space-y-1">
                      <label
                        htmlFor="peakHoursStart"
                        className="text-xs text-muted-foreground"
                      >
                        Hora inicio
                      </label>
                      <Input
                        id="peakHoursStart"
                        type="time"
                        {...register('peakHoursStart')}
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="peakHoursEnd"
                        className="text-xs text-muted-foreground"
                      >
                        Hora fin
                      </label>
                      <Input
                        id="peakHoursEnd"
                        type="time"
                        {...register('peakHoursEnd')}
                      />
                    </div>
                    <div className="space-y-1">
                      <label
                        htmlFor="peakMultiplier"
                        className="text-xs text-muted-foreground"
                      >
                        Multiplicador pico
                      </label>
                      <Input
                        id="peakMultiplier"
                        type="number"
                        step="0.01"
                        min="1"
                        {...register('peakMultiplier')}
                      />
                      {errors.peakMultiplier && (
                        <p className="text-xs text-destructive">
                          {errors.peakMultiplier.message}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Holiday multiplier */}
                <div className="max-w-xs space-y-2">
                  <label
                    htmlFor="holidayMultiplier"
                    className="text-sm font-medium"
                  >
                    Multiplicador feriados
                  </label>
                  <Input
                    id="holidayMultiplier"
                    type="number"
                    step="0.01"
                    min="1"
                    {...register('holidayMultiplier')}
                  />
                  {errors.holidayMultiplier && (
                    <p className="text-xs text-destructive">
                      {errors.holidayMultiplier.message}
                    </p>
                  )}
                </div>

                {/* Preview table */}
                <div>
                  <p className="mb-2 text-sm font-medium">
                    Vista previa de tarifas ({SAMPLE_DISTANCE_KM} km)
                  </p>
                  <div className="rounded-md border">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted/50">
                          <th className="px-4 py-2 text-left font-medium">
                            Pasajeros
                          </th>
                          <th className="px-4 py-2 text-left font-medium">
                            Multiplicador
                          </th>
                          <th className="px-4 py-2 text-right font-medium">
                            Normal
                          </th>
                          <th className="px-4 py-2 text-right font-medium">
                            Hora pico
                          </th>
                          <th className="px-4 py-2 text-right font-medium">
                            Feriado
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {previewRows.map((row) => (
                          <tr key={row.pax} className="border-b">
                            <td className="px-4 py-2">
                              {row.pax}{' '}
                              {row.pax === 1 ? 'pasajero' : 'pasajeros'}
                            </td>
                            <td className="px-4 py-2 tabular-nums">
                              x{row.multiplier.toFixed(2)}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatCurrency(row.normalFare)}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatCurrency(row.peakFare)}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatCurrency(row.holidayFare)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {createMutation.isError && (
                  <div className="rounded-md border border-destructive bg-destructive/10 p-3 text-sm text-destructive">
                    {(createMutation.error as any)?.response?.data?.message ??
                      'Error al crear la version de tarifas'}
                  </div>
                )}

                <div className="flex justify-end">
                  <Button
                    type="submit"
                    disabled={createMutation.isPending}
                  >
                    {createMutation.isPending ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Guardando...
                      </>
                    ) : (
                      'Crear nueva version'
                    )}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        {/* --- History tab --- */}
        <TabsContent value="history">
          <Card>
            <CardContent className="pt-6">
              {historyLoading ? (
                <div className="flex h-32 items-center justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : pricingHistory.length === 0 ? (
                <div className="py-12 text-center text-sm text-muted-foreground">
                  No hay versiones de tarifas registradas
                </div>
              ) : (
                <div className="rounded-md border">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b bg-muted/50">
                        <th className="px-4 py-2 text-left font-medium">
                          Version
                        </th>
                        <th className="px-4 py-2 text-left font-medium">
                          Estado
                        </th>
                        <th className="px-4 py-2 text-right font-medium">
                          Tarifa base
                        </th>
                        <th className="px-4 py-2 text-right font-medium">
                          Por km
                        </th>
                        <th className="px-4 py-2 text-right font-medium">
                          Pico
                        </th>
                        <th className="px-4 py-2 text-right font-medium">
                          Feriado
                        </th>
                        <th className="px-4 py-2 text-left font-medium">
                          Creado
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {pricingHistory.map((rule) => (
                        <tr key={rule.id} className="border-b">
                          <td className="px-4 py-2 tabular-nums">
                            v{rule.version}
                          </td>
                          <td className="px-4 py-2">
                            <Badge
                              variant={
                                rule.status === 'ACTIVE'
                                  ? 'success'
                                  : 'secondary'
                              }
                            >
                              {rule.status === 'ACTIVE'
                                ? 'Activa'
                                : 'Archivada'}
                            </Badge>
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {formatCurrency(rule.baseFare)}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {formatCurrency(rule.perKmFee)}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            x{rule.peakMultiplier.toFixed(2)}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            x{rule.holidayMultiplier.toFixed(2)}
                          </td>
                          <td className="px-4 py-2 text-muted-foreground">
                            {formatDateTime(rule.createdAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
