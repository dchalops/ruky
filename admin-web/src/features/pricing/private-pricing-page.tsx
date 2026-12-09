import { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Loader2,
  Plus,
  Pencil,
  ChevronDown,
  ChevronRight,
  DollarSign,
  Calculator,
} from 'lucide-react';

import api from '@/lib/api';
import { formatCurrency, formatDateTime } from '@/lib/utils';
import type { PrivatePricingRule, Category } from '@/types';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';

/* ---------- Schema ---------- */

const privatePricingSchema = z.object({
  categoryId: z.string().min(1, 'Selecciona una categoria'),
  baseFare: z.coerce.number().min(0, 'Debe ser >= 0'),
  perKmRate: z.coerce.number().min(0, 'Debe ser >= 0'),
  perMinRate: z.coerce.number().min(0, 'Debe ser >= 0'),
  minFare: z.coerce.number().min(0, 'Debe ser >= 0'),
  categoryMultiplier: z.coerce.number().min(0.01, 'Debe ser > 0'),
  nightSurchargePercent: z.coerce.number().min(0).max(100),
  airportFee: z.coerce.number().min(0),
  platformFeePercent: z.coerce.number().min(0).max(100),
});

type PrivatePricingFormData = z.infer<typeof privatePricingSchema>;

/* ---------- Fare calculator ---------- */

function computePrivateFare(
  baseFare: number,
  perKmRate: number,
  perMinRate: number,
  minFare: number,
  categoryMultiplier: number,
  nightSurchargePercent: number,
  airportFee: number,
  platformFeePercent: number,
  distanceKm: number,
  durationMin: number,
  isNight: boolean,
  isAirport: boolean,
): { subtotal: number; nightSurcharge: number; airport: number; platformFee: number; total: number; driverEarns: number } {
  const raw = baseFare + perKmRate * distanceKm + perMinRate * durationMin;
  const subtotal = Math.max(raw * categoryMultiplier, minFare);
  const nightSurcharge = isNight ? subtotal * (nightSurchargePercent / 100) : 0;
  const airport = isAirport ? airportFee : 0;
  const beforePlatform = subtotal + nightSurcharge + airport;
  const platformFee = beforePlatform * (platformFeePercent / 100);
  const total = beforePlatform;
  const driverEarns = total - platformFee;

  return { subtotal, nightSurcharge, airport, platformFee, total, driverEarns };
}

/* ---------- Component ---------- */

export function PrivatePricingPage() {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<PrivatePricingRule | null>(null);
  const [expandedCategory, setExpandedCategory] = useState<string | null>(null);

  // Preview inputs
  const [previewDistance, setPreviewDistance] = useState(10);
  const [previewDuration, setPreviewDuration] = useState(20);
  const [previewNight, setPreviewNight] = useState(false);
  const [previewAirport, setPreviewAirport] = useState(false);

  /* ---------- Queries ---------- */

  const { data: rules = [], isLoading } = useQuery<PrivatePricingRule[]>({
    queryKey: ['private-pricing'],
    queryFn: async () => {
      const res = await api.get<PrivatePricingRule[]>('/private-pricing');
      return res.data;
    },
  });

  const { data: categories = [] } = useQuery<Category[]>({
    queryKey: ['categories'],
    queryFn: async () => {
      const res = await api.get<Category[]>('/categories');
      return res.data;
    },
  });

  /* ---------- Group rules by category ---------- */

  const groupedRules = useMemo(() => {
    const groups: Record<string, { categoryName: string; active: PrivatePricingRule | null; historical: PrivatePricingRule[] }> = {};

    rules.forEach((rule) => {
      if (!groups[rule.categoryId]) {
        groups[rule.categoryId] = {
          categoryName: rule.categoryName,
          active: null,
          historical: [],
        };
      }
      if (rule.status === 'ACTIVE') {
        groups[rule.categoryId].active = rule;
      } else {
        groups[rule.categoryId].historical.push(rule);
      }
    });

    // Sort historical by version desc
    Object.values(groups).forEach((g) => {
      g.historical.sort((a, b) => b.version - a.version);
    });

    return groups;
  }, [rules]);

  /* ---------- Form ---------- */

  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors },
  } = useForm<PrivatePricingFormData>({
    resolver: zodResolver(privatePricingSchema),
    defaultValues: {
      categoryId: '',
      baseFare: 1.50,
      perKmRate: 0.40,
      perMinRate: 0.10,
      minFare: 2.50,
      categoryMultiplier: 1.0,
      nightSurchargePercent: 25,
      airportFee: 2.00,
      platformFeePercent: 20,
    },
  });

  const formValues = watch();

  /* ---------- Preview ---------- */

  const preview = useMemo(() => {
    return computePrivateFare(
      formValues.baseFare || 0,
      formValues.perKmRate || 0,
      formValues.perMinRate || 0,
      formValues.minFare || 0,
      formValues.categoryMultiplier || 1,
      formValues.nightSurchargePercent || 0,
      formValues.airportFee || 0,
      formValues.platformFeePercent || 0,
      previewDistance,
      previewDuration,
      previewNight,
      previewAirport,
    );
  }, [formValues, previewDistance, previewDuration, previewNight, previewAirport]);

  /* ---------- Mutation ---------- */

  const createMutation = useMutation({
    mutationFn: async (data: PrivatePricingFormData) => {
      const res = await api.post('/private-pricing', data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['private-pricing'] });
      setDialogOpen(false);
      setEditingRule(null);
    },
  });

  /* ---------- Handlers ---------- */

  function openCreate() {
    setEditingRule(null);
    reset({
      categoryId: '',
      baseFare: 1.50,
      perKmRate: 0.40,
      perMinRate: 0.10,
      minFare: 2.50,
      categoryMultiplier: 1.0,
      nightSurchargePercent: 25,
      airportFee: 2.00,
      platformFeePercent: 20,
    });
    setDialogOpen(true);
  }

  function openEdit(rule: PrivatePricingRule) {
    setEditingRule(rule);
    reset({
      categoryId: rule.categoryId,
      baseFare: rule.baseFare,
      perKmRate: rule.perKmRate,
      perMinRate: rule.perMinRate,
      minFare: rule.minFare,
      categoryMultiplier: rule.categoryMultiplier,
      nightSurchargePercent: rule.nightSurchargePercent,
      airportFee: rule.airportFee,
      platformFeePercent: rule.platformFeePercent,
    });
    setDialogOpen(true);
  }

  function onSubmit(data: PrivatePricingFormData) {
    createMutation.mutate(data);
  }

  /* ---------- Render ---------- */

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <DollarSign className="h-6 w-6" />
            Tarifas Privadas
          </h1>
          <p className="text-muted-foreground">
            Reglas de precios para viajes privados por categoria
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="mr-2 h-4 w-4" />
          Nueva version
        </Button>
      </div>

      {/* Rules table by category */}
      {isLoading ? (
        <div className="flex h-48 items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : Object.keys(groupedRules).length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <p className="text-muted-foreground">
              No hay reglas de precios privados configuradas
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {Object.entries(groupedRules).map(([catId, group]) => (
            <Card key={catId}>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base">{group.categoryName}</CardTitle>
                  {group.active && (
                    <div className="flex items-center gap-2">
                      <Badge variant="success">v{group.active.version} Activa</Badge>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => openEdit(group.active!)}
                        aria-label="Editar regla activa"
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {group.active ? (
                  <div className="rounded-md border">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b bg-muted/50">
                          <th className="px-3 py-2 text-left font-medium">Base</th>
                          <th className="px-3 py-2 text-left font-medium">Per km</th>
                          <th className="px-3 py-2 text-left font-medium">Per min</th>
                          <th className="px-3 py-2 text-left font-medium">Min</th>
                          <th className="px-3 py-2 text-left font-medium">Mult.</th>
                          <th className="px-3 py-2 text-left font-medium">Noche</th>
                          <th className="px-3 py-2 text-left font-medium">Aeropuerto</th>
                          <th className="px-3 py-2 text-left font-medium">Plataforma</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          <td className="px-3 py-2 tabular-nums">{formatCurrency(group.active.baseFare)}</td>
                          <td className="px-3 py-2 tabular-nums">{formatCurrency(group.active.perKmRate)}</td>
                          <td className="px-3 py-2 tabular-nums">{formatCurrency(group.active.perMinRate)}</td>
                          <td className="px-3 py-2 tabular-nums">{formatCurrency(group.active.minFare)}</td>
                          <td className="px-3 py-2 tabular-nums">x{group.active.categoryMultiplier.toFixed(2)}</td>
                          <td className="px-3 py-2 tabular-nums">{group.active.nightSurchargePercent}%</td>
                          <td className="px-3 py-2 tabular-nums">{formatCurrency(group.active.airportFee)}</td>
                          <td className="px-3 py-2 tabular-nums">{group.active.platformFeePercent}%</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">Sin regla activa</p>
                )}

                {/* History expandable */}
                {group.historical.length > 0 && (
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedCategory(expandedCategory === catId ? null : catId)
                      }
                      className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      {expandedCategory === catId ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronRight className="h-3 w-3" />
                      )}
                      Historial ({group.historical.length} versiones)
                    </button>
                    {expandedCategory === catId && (
                      <div className="mt-2 rounded-md border">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b bg-muted/50">
                              <th className="px-3 py-1.5 text-left font-medium">Version</th>
                              <th className="px-3 py-1.5 text-left font-medium">Base</th>
                              <th className="px-3 py-1.5 text-left font-medium">Per km</th>
                              <th className="px-3 py-1.5 text-left font-medium">Per min</th>
                              <th className="px-3 py-1.5 text-left font-medium">Mult.</th>
                              <th className="px-3 py-1.5 text-left font-medium">Desde</th>
                              <th className="px-3 py-1.5 text-left font-medium">Hasta</th>
                            </tr>
                          </thead>
                          <tbody>
                            {group.historical.map((rule) => (
                              <tr key={rule.id} className="border-b">
                                <td className="px-3 py-1.5 tabular-nums">v{rule.version}</td>
                                <td className="px-3 py-1.5 tabular-nums">{formatCurrency(rule.baseFare)}</td>
                                <td className="px-3 py-1.5 tabular-nums">{formatCurrency(rule.perKmRate)}</td>
                                <td className="px-3 py-1.5 tabular-nums">{formatCurrency(rule.perMinRate)}</td>
                                <td className="px-3 py-1.5 tabular-nums">x{rule.categoryMultiplier.toFixed(2)}</td>
                                <td className="px-3 py-1.5 text-muted-foreground">{formatDateTime(rule.validFrom)}</td>
                                <td className="px-3 py-1.5 text-muted-foreground">
                                  {rule.validTo ? formatDateTime(rule.validTo) : '-'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create/Edit dialog */}
      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (!open) {
            setDialogOpen(false);
            setEditingRule(null);
          }
        }}
      >
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingRule
                ? `Editar tarifa - ${editingRule.categoryName}`
                : 'Nueva version de tarifa privada'}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-6">
            {/* Category select */}
            <div className="space-y-2">
              <label className="text-sm font-medium">Categoria</label>
              <select
                className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                {...register('categoryId')}
                disabled={!!editingRule}
              >
                <option value="">Seleccionar categoria...</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
              {errors.categoryId && (
                <p className="text-xs text-destructive">{errors.categoryId.message}</p>
              )}
            </div>

            {/* Rate fields */}
            <div className="grid gap-4 sm:grid-cols-2">
              <FieldInput label="Tarifa base (USD)" id="baseFare" register={register('baseFare')} error={errors.baseFare?.message} />
              <FieldInput label="Tarifa por km (USD)" id="perKmRate" register={register('perKmRate')} error={errors.perKmRate?.message} />
              <FieldInput label="Tarifa por min (USD)" id="perMinRate" register={register('perMinRate')} error={errors.perMinRate?.message} />
              <FieldInput label="Tarifa minima (USD)" id="minFare" register={register('minFare')} error={errors.minFare?.message} />
              <FieldInput label="Multiplicador categoria" id="categoryMultiplier" register={register('categoryMultiplier')} error={errors.categoryMultiplier?.message} step="0.01" />
              <FieldInput label="Recargo nocturno (%) · 22:00–06:00" id="nightSurchargePercent" register={register('nightSurchargePercent')} error={errors.nightSurchargePercent?.message} />
              <FieldInput label="Fee aeropuerto (USD) · origen o destino en aeropuerto" id="airportFee" register={register('airportFee')} error={errors.airportFee?.message} />
              <FieldInput label="Fee plataforma (%)" id="platformFeePercent" register={register('platformFeePercent')} error={errors.platformFeePercent?.message} />
            </div>

            {/* Live preview */}
            <div className="space-y-3 rounded-lg border p-4">
              <div className="flex items-center gap-2">
                <Calculator className="h-4 w-4 text-muted-foreground" />
                <p className="text-sm font-medium">Vista previa de tarifa</p>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="space-y-1">
                  <label className="text-[10px] text-muted-foreground">Distancia (km)</label>
                  <Input
                    type="number"
                    min={1}
                    max={100}
                    value={previewDistance}
                    onChange={(e) => setPreviewDistance(Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] text-muted-foreground">Duracion (min)</label>
                  <Input
                    type="number"
                    min={1}
                    max={180}
                    value={previewDuration}
                    onChange={(e) => setPreviewDuration(Number(e.target.value))}
                  />
                </div>
                <div className="flex items-end gap-2">
                  <label className="flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={previewNight}
                      onChange={(e) => setPreviewNight(e.target.checked)}
                      className="rounded"
                    />
                    Noche
                  </label>
                </div>
                <div className="flex items-end gap-2">
                  <label className="flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={previewAirport}
                      onChange={(e) => setPreviewAirport(e.target.checked)}
                      className="rounded"
                    />
                    Aeropuerto
                  </label>
                </div>
              </div>

              <div className="rounded-md border">
                <table className="w-full text-sm">
                  <tbody>
                    <tr className="border-b">
                      <td className="px-3 py-1.5 text-muted-foreground">Subtotal</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{formatCurrency(preview.subtotal)}</td>
                    </tr>
                    {preview.nightSurcharge > 0 && (
                      <tr className="border-b">
                        <td className="px-3 py-1.5 text-muted-foreground">Recargo nocturno</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">+{formatCurrency(preview.nightSurcharge)}</td>
                      </tr>
                    )}
                    {preview.airport > 0 && (
                      <tr className="border-b">
                        <td className="px-3 py-1.5 text-muted-foreground">Fee aeropuerto</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">+{formatCurrency(preview.airport)}</td>
                      </tr>
                    )}
                    <tr className="border-b bg-muted/30 font-medium">
                      <td className="px-3 py-2">Total pasajero</td>
                      <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(preview.total)}</td>
                    </tr>
                    <tr className="border-b">
                      <td className="px-3 py-1.5 text-muted-foreground">Fee plataforma</td>
                      <td className="px-3 py-1.5 text-right tabular-nums text-destructive">-{formatCurrency(preview.platformFee)}</td>
                    </tr>
                    <tr className="bg-green-50 font-medium">
                      <td className="px-3 py-2 text-green-700">Conductor recibe</td>
                      <td className="px-3 py-2 text-right tabular-nums text-green-700">{formatCurrency(preview.driverEarns)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {createMutation.isError && (
              <div className="rounded-md border border-destructive bg-destructive/10 p-3 text-sm text-destructive">
                {(createMutation.error as any)?.response?.data?.message ??
                  'Error al guardar la tarifa'}
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setDialogOpen(false);
                  setEditingRule(null);
                }}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={createMutation.isPending}>
                {createMutation.isPending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Guardando...
                  </>
                ) : (
                  'Crear nueva version'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ---------- Helper input component ---------- */

function FieldInput({
  label,
  id,
  register,
  error,
  step = '0.01',
}: {
  label: string;
  id: string;
  register: ReturnType<typeof import('react-hook-form').useForm>['register'] extends (...args: any) => infer R ? R : any;
  error?: string;
  step?: string;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-xs font-medium">
        {label}
      </label>
      <Input id={id} type="number" step={step} min="0" {...register} />
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}
