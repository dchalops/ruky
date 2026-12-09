import { useState, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  ArrowLeft,
  Edit,
  Trash2,
  Power,
  Loader2,
  Image,
  FileText,
  AlertTriangle,
  Upload,
} from 'lucide-react';
import api from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';
import type { Vehicle, PaginatedResponse, Booking } from '@/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DataTable } from '@/components/data-table/data-table';
import { type ColumnDef } from '@tanstack/react-table';

// ---------- Status helpers ----------

const statusConfig: Record<Vehicle['status'], { label: string; variant: 'success' | 'secondary' | 'warning' }> = {
  ACTIVE: { label: 'Activo', variant: 'success' },
  INACTIVE: { label: 'Inactivo', variant: 'secondary' },
  MAINTENANCE: { label: 'Mantenimiento', variant: 'warning' },
  PENDING_REVIEW: { label: 'Por revisar (registrado por el conductor)', variant: 'warning' },
  RETIRED: { label: 'Retirado', variant: 'secondary' },
};

// ---------- Edit form schema ----------

/** Seat layouts supported by the passenger app's seat picker. */
const VEHICLE_SEAT_OPTIONS = [
  { value: 4, label: '5 asientos (chofer + 4 pasajeros)' },
  { value: 6, label: '7 asientos (chofer + 6 pasajeros)' },
] as const;

const SEAT_SELECT_CLASS =
  'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

const vehicleEditSchema = z.object({
  plate: z.string().min(1, 'La placa es obligatoria')
    .transform((v) => v.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{3}-\d{3,4}$/, 'Formato: ABC-1234')),
  brand: z.string().min(1, 'La marca es obligatoria').max(50),
  model: z.string().min(1, 'El modelo es obligatorio').max(50),
  year: z.coerce.number().min(2000, 'Ano minimo 2000').max(2030),
  color: z.string().min(1, 'El color es obligatorio').max(30),
  categoryId: z.string().optional(),
  // Pasajeros (sin el chofer): 4 = auto de 5 asientos, 6 = van de 7 asientos.
  capacity: z.coerce
    .number()
    .refine((v) => VEHICLE_SEAT_OPTIONS.some((o) => o.value === v), 'Elige 5 o 7 asientos')
    .optional(),
  photoUrl: z.string().optional().or(z.literal('')),
  soatExpiresAt: z.string().optional().or(z.literal('')),
  rtmExpiresAt: z.string().optional().or(z.literal('')),
});

type VehicleEditFormValues = z.infer<typeof vehicleEditSchema>;

// ---------- Trip history columns ----------

const tripColumns: ColumnDef<Booking, unknown>[] = [
  { accessorKey: 'id', header: 'ID' },
  { accessorKey: 'routeName', header: 'Ruta' },
  { accessorKey: 'clientName', header: 'Cliente' },
  {
    accessorKey: 'createdAt',
    header: 'Fecha',
    cell: ({ row }) => formatDate(row.original.createdAt),
  },
  {
    accessorKey: 'status',
    header: 'Estado',
    cell: ({ row }) => <Badge variant="outline">{row.original.status}</Badge>,
  },
];

// ---------- Photo upload helper ----------

function VehiclePhotoUpload({
  value,
  onChange,
}: {
  value: string;
  onChange: (url: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string>(value || '');
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const handleFile = async (file: File) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Solo JPEG, PNG o WebP');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('Maximo 5 MB');
      return;
    }

    setError('');
    setPreview(URL.createObjectURL(file));
    setUploading(true);

    try {
      const formData = new FormData();
      formData.append('file', file);
      const token = localStorage.getItem('access_token');
      const res = await fetch('/api/v1/admin/uploads', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || `Error ${res.status}`);
      }
      const { url } = await res.json();
      onChange(url);
      setPreview(url);
    } catch (err: any) {
      setError(err.message || 'Error al subir archivo');
      setPreview('');
      onChange('');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-2">
      <label className="text-sm font-medium">Foto del vehiculo</label>
      <div
        className={cn(
          'relative flex flex-col items-center justify-center rounded-md border-2 border-dashed p-4 cursor-pointer transition-colors',
          'hover:border-primary/50 hover:bg-muted/50',
          uploading && 'pointer-events-none opacity-60',
        )}
        onClick={() => inputRef.current?.click()}
      >
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleFile(file);
          }}
        />
        {preview ? (
          <img
            src={preview}
            alt="Preview"
            className="max-h-32 rounded-md object-cover"
          />
        ) : (
          <div className="flex flex-col items-center gap-1 text-muted-foreground">
            <Upload className="h-8 w-8" />
            <span className="text-sm">Click para seleccionar imagen</span>
            <span className="text-xs">JPEG, PNG o WebP — max 5 MB</span>
          </div>
        )}
        {uploading && (
          <div className="absolute inset-0 flex items-center justify-center rounded-md bg-background/60">
            <Loader2 className="h-6 w-6 animate-spin" />
          </div>
        )}
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

// ---------- Component ----------

export function VehicleDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [editOpen, setEditOpen] = useState(false);
  const [tripPage, setTripPage] = useState(1);
  const tripLimit = 10;

  const isNew = id === 'new';

  // ---- Fetch vehicle ----
  const {
    data: vehicle,
    isLoading,
    isError,
  } = useQuery<Vehicle>({
    queryKey: ['vehicle', id],
    queryFn: async () => {
      const { data } = await api.get(`/vehicles/${id}`);
      return data;
    },
    enabled: !!id && !isNew,
  });

  // ---- Fetch trips ----
  const { data: tripsData, isLoading: tripsLoading } = useQuery<PaginatedResponse<Booking>>({
    queryKey: ['vehicle-trips', id, tripPage, tripLimit],
    queryFn: async () => {
      try {
        const { data } = await api.get(`/vehicles/${id}/trips`, {
          params: { page: tripPage, limit: tripLimit },
        });
        return data;
      } catch {
        return { data: [], total: 0, page: 1, limit: tripLimit, totalPages: 0 };
      }
    },
    enabled: !!id && !isNew,
  });

  // ---- Fetch categories ----
  const { data: categories } = useQuery<{ id: string; name: string }[]>({
    queryKey: ['service-categories'],
    queryFn: async () => {
      const { data } = await api.get('/service-categories');
      return Array.isArray(data) ? data : data?.data ?? [];
    },
  });

  // ---- Create mutation ----
  const createMutation = useMutation({
    mutationFn: async (values: VehicleEditFormValues) => {
      const payload = { ...values };
      if (!payload.photoUrl) delete payload.photoUrl;
      if (!payload.soatExpiresAt) delete payload.soatExpiresAt;
      if (!payload.rtmExpiresAt) delete payload.rtmExpiresAt;
      const { data } = await api.post('/vehicles', payload);
      return data;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['vehicles'] });
      navigate(`/vehicles/${data.id}`);
    },
  });

  // ---- Edit mutation ----
  const editMutation = useMutation({
    mutationFn: async (values: VehicleEditFormValues) => {
      const payload = { ...values };
      // Remove empty optional strings so backend doesn't reject them
      if (!payload.photoUrl) delete payload.photoUrl;
      if (!payload.soatExpiresAt) delete payload.soatExpiresAt;
      if (!payload.rtmExpiresAt) delete payload.rtmExpiresAt;
      const { data } = await api.put(`/vehicles/${id}`, payload);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vehicle', id] });
      queryClient.invalidateQueries({ queryKey: ['vehicles'] });
      setEditOpen(false);
    },
  });

  // ---- Delete mutation ----
  const deleteMutation = useMutation({
    mutationFn: async () => {
      await api.delete(`/vehicles/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vehicles'] });
      navigate('/vehicles');
    },
  });

  // ---- Deactivate / Activate mutation ----
  const toggleStatusMutation = useMutation({
    mutationFn: async (newStatus: Vehicle['status']) => {
      const { data } = await api.put(`/vehicles/${id}`, { status: newStatus });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['vehicle', id] });
      queryClient.invalidateQueries({ queryKey: ['vehicles'] });
    },
  });

  // ---- Edit form ----
  const form = useForm<VehicleEditFormValues>({
    resolver: zodResolver(vehicleEditSchema),
    values: vehicle
      ? {
          plate: vehicle.plate,
          brand: vehicle.brand,
          model: vehicle.model,
          year: vehicle.year,
          color: vehicle.color,
          categoryId: vehicle.categoryId,
          capacity: vehicle.capacity,
          photoUrl: vehicle.photoUrl ?? '',
          soatExpiresAt: vehicle.soatExpiresAt ? vehicle.soatExpiresAt.slice(0, 10) : '',
          rtmExpiresAt: vehicle.rtmExpiresAt ? vehicle.rtmExpiresAt.slice(0, 10) : '',
        }
      : undefined,
  });

  // ---- Create form ----
  const createForm = useForm<VehicleEditFormValues>({
    resolver: zodResolver(vehicleEditSchema),
  });

  if (isNew) {
    return (
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <Button variant="ghost" size="icon" onClick={() => navigate('/vehicles')} aria-label="Volver">
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <h1 className="text-2xl font-bold tracking-tight">Nuevo Vehiculo</h1>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Datos del Vehiculo</CardTitle>
          </CardHeader>
          <CardContent>
            <form
              onSubmit={createForm.handleSubmit((values) => createMutation.mutate(values))}
              className="space-y-4 max-w-2xl"
            >
              <div className="space-y-2">
                <label htmlFor="new-plate" className="text-sm font-medium">Placa</label>
                <Input id="new-plate" placeholder="ABC-1234" {...createForm.register('plate')} />
                {createForm.formState.errors.plate && (
                  <p className="text-xs text-destructive">{createForm.formState.errors.plate.message}</p>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label htmlFor="new-brand" className="text-sm font-medium">Marca</label>
                  <Input id="new-brand" {...createForm.register('brand')} />
                  {createForm.formState.errors.brand && (
                    <p className="text-xs text-destructive">{createForm.formState.errors.brand.message}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <label htmlFor="new-model" className="text-sm font-medium">Modelo</label>
                  <Input id="new-model" {...createForm.register('model')} />
                  {createForm.formState.errors.model && (
                    <p className="text-xs text-destructive">{createForm.formState.errors.model.message}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label htmlFor="new-year" className="text-sm font-medium">Ano</label>
                  <Input id="new-year" type="number" {...createForm.register('year')} />
                  {createForm.formState.errors.year && (
                    <p className="text-xs text-destructive">{createForm.formState.errors.year.message}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <label htmlFor="new-color" className="text-sm font-medium">Color</label>
                  <Input id="new-color" {...createForm.register('color')} />
                  {createForm.formState.errors.color && (
                    <p className="text-xs text-destructive">{createForm.formState.errors.color.message}</p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-sm font-medium">Categoria</label>
                  <Select
                    value={createForm.watch('categoryId')}
                    onValueChange={(val) => createForm.setValue('categoryId', val, { shouldValidate: true })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Seleccionar..." />
                    </SelectTrigger>
                    <SelectContent>
                      {(categories ?? []).map((cat) => (
                        <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {createForm.formState.errors.categoryId && (
                    <p className="text-xs text-destructive">{createForm.formState.errors.categoryId.message}</p>
                  )}
                </div>
                <div className="space-y-2">
                  <label htmlFor="new-capacity" className="text-sm font-medium">Asientos</label>
                  <select id="new-capacity" className={SEAT_SELECT_CLASS} defaultValue="" {...createForm.register('capacity')}>
                  <option value="" disabled>Elige los asientos</option>
                  {VEHICLE_SEAT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
                  {createForm.formState.errors.capacity && (
                    <p className="text-xs text-destructive">{createForm.formState.errors.capacity.message}</p>
                  )}
                </div>
              </div>

              <VehiclePhotoUpload
                value={createForm.watch('photoUrl') ?? ''}
                onChange={(url) => createForm.setValue('photoUrl', url, { shouldValidate: true })}
              />

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label htmlFor="new-soat" className="text-sm font-medium">Vencimiento SOAT</label>
                  <Input id="new-soat" type="date" {...createForm.register('soatExpiresAt')} />
                </div>
                <div className="space-y-2">
                  <label htmlFor="new-rtm" className="text-sm font-medium">Vencimiento RTM</label>
                  <Input id="new-rtm" type="date" {...createForm.register('rtmExpiresAt')} />
                </div>
              </div>

              {createMutation.isError && (
                <div className="rounded-md border border-destructive bg-destructive/10 p-3 text-sm text-destructive">
                  {((createMutation.error as any)?.response?.data?.message) ??
                    JSON.stringify((createMutation.error as any)?.response?.data) ??
                    'Error al crear vehiculo'}
                </div>
              )}

              <div className="flex gap-2 pt-4">
                <Button type="button" variant="outline" onClick={() => navigate('/vehicles')}>
                  Cancelar
                </Button>
                <Button type="submit" disabled={createMutation.isPending}>
                  {createMutation.isPending ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Creando...
                    </>
                  ) : (
                    'Crear Vehiculo'
                  )}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-24">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (isError || !vehicle) {
    return (
      <div className="py-24 text-center">
        <p className="text-muted-foreground">No se pudo cargar el vehiculo.</p>
        <Button variant="outline" className="mt-4" onClick={() => navigate('/vehicles')}>
          Volver a vehiculos
        </Button>
      </div>
    );
  }

  const statusCfg = statusConfig[vehicle.status] ?? { label: vehicle.status ?? 'N/A', variant: 'secondary' as const };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => navigate('/vehicles')} aria-label="Volver">
          <ArrowLeft className="h-5 w-5" />
        </Button>
        <div className="flex-1">
          <h1 className="text-2xl font-bold tracking-tight">
            {vehicle.brand} {vehicle.model} &mdash; {vehicle.plate}
          </h1>
          <p className="text-muted-foreground">
            {vehicle.year} &middot; {vehicle.color} &middot; {vehicle.capacity + 1} asientos ({vehicle.capacity} pasajeros)
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setEditOpen(true)}>
            <Edit className="mr-2 h-4 w-4" />
            Editar
          </Button>
          {vehicle.status === 'ACTIVE' ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => toggleStatusMutation.mutate('MAINTENANCE')}
              disabled={toggleStatusMutation.isPending}
            >
              <Power className="mr-2 h-4 w-4" />
              Desactivar
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => toggleStatusMutation.mutate('ACTIVE')}
              disabled={toggleStatusMutation.isPending}
            >
              <Power className="mr-2 h-4 w-4" />
              Activar
            </Button>
          )}
          <Button
            variant="destructive"
            size="sm"
            onClick={() => {
              if (window.confirm('Esta seguro de eliminar este vehiculo?')) {
                deleteMutation.mutate();
              }
            }}
            disabled={deleteMutation.isPending}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            Eliminar
          </Button>
        </div>
      </div>

      {/* Info card */}
      <div className="grid gap-6 md:grid-cols-3">
        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Informacion del Vehiculo</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
              <div>
                <dt className="font-medium text-muted-foreground">Placa</dt>
                <dd>{vehicle.plate}</dd>
              </div>
              <div>
                <dt className="font-medium text-muted-foreground">Marca</dt>
                <dd>{vehicle.brand}</dd>
              </div>
              <div>
                <dt className="font-medium text-muted-foreground">Modelo</dt>
                <dd>{vehicle.model}</dd>
              </div>
              <div>
                <dt className="font-medium text-muted-foreground">Ano</dt>
                <dd>{vehicle.year}</dd>
              </div>
              <div>
                <dt className="font-medium text-muted-foreground">Color</dt>
                <dd>{vehicle.color}</dd>
              </div>
              <div>
                <dt className="font-medium text-muted-foreground">Capacidad</dt>
                <dd>{vehicle.capacity + 1} asientos ({vehicle.capacity} pasajeros + chofer)</dd>
              </div>
              <div>
                <dt className="font-medium text-muted-foreground">Categoria</dt>
                <dd>
                  <Badge variant="outline">{vehicle.categoryName}</Badge>
                </dd>
              </div>
            </dl>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Estado</CardTitle>
            </CardHeader>
            <CardContent>
              <Badge variant={statusCfg.variant}>{statusCfg.label}</Badge>
            </CardContent>
          </Card>

          {/* Photo */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Image className="h-4 w-4" />
                Foto
              </CardTitle>
            </CardHeader>
            <CardContent>
              {vehicle.photoUrl ? (
                <img
                  src={vehicle.photoUrl}
                  alt={`${vehicle.brand} ${vehicle.model}`}
                  className="w-full rounded-md object-cover max-h-48"
                  onError={(e) => {
                    (e.target as HTMLImageElement).style.display = 'none';
                  }}
                />
              ) : (
                <p className="text-sm text-muted-foreground">Sin foto registrada</p>
              )}
            </CardContent>
          </Card>

          {/* Documents */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <FileText className="h-4 w-4" />
                Documentos
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div>
                <p className="text-xs font-medium text-muted-foreground">SOAT</p>
                {vehicle.soatExpiresAt ? (
                  <div className="flex items-center gap-2">
                    <span className="text-sm">Vence: {new Date(vehicle.soatExpiresAt).toLocaleDateString('es-EC')}</span>
                    {new Date(vehicle.soatExpiresAt) < new Date() && (
                      <Badge variant="destructive" className="text-xs">
                        <AlertTriangle className="mr-1 h-3 w-3" />
                        Vencido
                      </Badge>
                    )}
                  </div>
                ) : (
                  <span className="text-sm text-muted-foreground">No registrado</span>
                )}
              </div>
              <div>
                <p className="text-xs font-medium text-muted-foreground">Revision Tecnica (RTM)</p>
                {vehicle.rtmExpiresAt ? (
                  <div className="flex items-center gap-2">
                    <span className="text-sm">Vence: {new Date(vehicle.rtmExpiresAt).toLocaleDateString('es-EC')}</span>
                    {new Date(vehicle.rtmExpiresAt) < new Date() && (
                      <Badge variant="destructive" className="text-xs">
                        <AlertTriangle className="mr-1 h-3 w-3" />
                        Vencido
                      </Badge>
                    )}
                  </div>
                ) : (
                  <span className="text-sm text-muted-foreground">No registrado</span>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Trip history */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Historial de Viajes</CardTitle>
        </CardHeader>
        <CardContent>
          <DataTable<Booking>
            columns={tripColumns}
            data={tripsData?.data ?? []}
            totalPages={tripsData?.totalPages ?? 1}
            currentPage={tripPage}
            onPageChange={setTripPage}
            isLoading={tripsLoading}
          />
        </CardContent>
      </Card>

      {/* Edit dialog */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Editar Vehiculo</DialogTitle>
            <DialogDescription>Modifique los datos del vehiculo.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={form.handleSubmit((values) => editMutation.mutate(values))}
            className="space-y-4"
          >
            <div className="space-y-2">
              <label htmlFor="edit-plate" className="text-sm font-medium">
                Placa
              </label>
              <Input id="edit-plate" {...form.register('plate')} />
              {form.formState.errors.plate && (
                <p className="text-xs text-destructive">{form.formState.errors.plate.message}</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label htmlFor="edit-brand" className="text-sm font-medium">
                  Marca
                </label>
                <Input id="edit-brand" {...form.register('brand')} />
                {form.formState.errors.brand && (
                  <p className="text-xs text-destructive">{form.formState.errors.brand.message}</p>
                )}
              </div>
              <div className="space-y-2">
                <label htmlFor="edit-model" className="text-sm font-medium">
                  Modelo
                </label>
                <Input id="edit-model" {...form.register('model')} />
                {form.formState.errors.model && (
                  <p className="text-xs text-destructive">{form.formState.errors.model.message}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label htmlFor="edit-year" className="text-sm font-medium">
                  Ano
                </label>
                <Input id="edit-year" type="number" {...form.register('year')} />
                {form.formState.errors.year && (
                  <p className="text-xs text-destructive">{form.formState.errors.year.message}</p>
                )}
              </div>
              <div className="space-y-2">
                <label htmlFor="edit-color" className="text-sm font-medium">
                  Color
                </label>
                <Input id="edit-color" {...form.register('color')} />
                {form.formState.errors.color && (
                  <p className="text-xs text-destructive">{form.formState.errors.color.message}</p>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-sm font-medium">Categoria</label>
                <Select
                  value={form.watch('categoryId')}
                  onValueChange={(val) => form.setValue('categoryId', val, { shouldValidate: true })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Seleccionar..." />
                  </SelectTrigger>
                  <SelectContent>
                    {(categories ?? []).map((cat) => (
                      <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>
                    ))}
                    {/* Fallback if categories haven't loaded yet */}
                    {!(categories ?? []).find((c) => c.id === vehicle.categoryId) && vehicle.categoryId && (
                      <SelectItem value={vehicle.categoryId}>{vehicle.categoryName}</SelectItem>
                    )}
                  </SelectContent>
                </Select>
                {form.formState.errors.categoryId && (
                  <p className="text-xs text-destructive">{form.formState.errors.categoryId.message}</p>
                )}
              </div>
              <div className="space-y-2">
                <label htmlFor="edit-capacity" className="text-sm font-medium">
                  Asientos
                </label>
                <select id="edit-capacity" className={SEAT_SELECT_CLASS} defaultValue="" {...form.register('capacity')}>
                  <option value="" disabled>Elige los asientos</option>
                  {VEHICLE_SEAT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
                {form.formState.errors.capacity && (
                  <p className="text-xs text-destructive">{form.formState.errors.capacity.message}</p>
                )}
              </div>
            </div>

            <VehiclePhotoUpload
              value={form.watch('photoUrl') ?? ''}
              onChange={(url) => form.setValue('photoUrl', url, { shouldValidate: true })}
            />

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label htmlFor="edit-soat" className="text-sm font-medium">Vencimiento SOAT</label>
                <Input id="edit-soat" type="date" {...form.register('soatExpiresAt')} />
              </div>
              <div className="space-y-2">
                <label htmlFor="edit-rtm" className="text-sm font-medium">Vencimiento RTM</label>
                <Input id="edit-rtm" type="date" {...form.register('rtmExpiresAt')} />
              </div>
            </div>

            {editMutation.isError && (
              <div className="rounded-md border border-destructive bg-destructive/10 p-3 text-sm text-destructive">
                {((editMutation.error as any)?.response?.data?.message) ?? 'Error al guardar'}
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={editMutation.isPending}>
                {editMutation.isPending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Guardando...
                  </>
                ) : (
                  'Guardar'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
