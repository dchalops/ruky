import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, Edit, Loader2, Power, Layers } from 'lucide-react';
import api from '@/lib/api';
import type { Category } from '@/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

/* ---------- Schema ---------- */

const categorySchema = z.object({
  name: z.string().min(1, 'El nombre es obligatorio').max(60),
  description: z.string().max(300).optional(),
  icon: z.string().max(60).optional(),
});

type CategoryFormData = z.infer<typeof categorySchema>;

/* ---------- Component ---------- */

export function CategoriesPage() {
  const queryClient = useQueryClient();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);

  // Fetch categories
  const { data: categories, isLoading } = useQuery<Category[]>({
    queryKey: ['service-categories'],
    queryFn: async () => {
      const { data } = await api.get('/service-categories');
      return Array.isArray(data) ? data : data?.data ?? [];
    },
  });

  // Form
  const form = useForm<CategoryFormData>({
    resolver: zodResolver(categorySchema),
  });

  // Create
  const createMutation = useMutation({
    mutationFn: async (values: CategoryFormData) => {
      const { data } = await api.post('/service-categories', values);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['service-categories'] });
      closeDialog();
    },
  });

  // Update
  const updateMutation = useMutation({
    mutationFn: async ({ id, values }: { id: string; values: Partial<CategoryFormData & { active: boolean }> }) => {
      const { data } = await api.put(`/service-categories/${id}`, values);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['service-categories'] });
      closeDialog();
    },
  });

  const openCreate = () => {
    setEditing(null);
    form.reset({ name: '', description: '', icon: '' });
    setDialogOpen(true);
  };

  const openEdit = (cat: Category) => {
    setEditing(cat);
    form.reset({ name: cat.name, description: cat.description ?? '', icon: cat.icon ?? '' });
    setDialogOpen(true);
  };

  const closeDialog = () => {
    setDialogOpen(false);
    setEditing(null);
    form.reset();
  };

  const onSubmit = (values: CategoryFormData) => {
    if (editing) {
      updateMutation.mutate({ id: editing.id, values });
    } else {
      createMutation.mutate(values);
    }
  };

  const toggleActive = (cat: Category) => {
    updateMutation.mutate({ id: cat.id, values: { active: !cat.active } });
  };

  const isPending = createMutation.isPending || updateMutation.isPending;
  const mutationError = createMutation.error || updateMutation.error;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Categorias de Servicio</h1>
          <p className="text-muted-foreground">Gestiona las categorias para rutas y vehiculos.</p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="mr-2 h-4 w-4" />
          Nueva Categoria
        </Button>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-24">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      ) : (categories ?? []).length === 0 ? (
        <div className="flex flex-col items-center justify-center py-24 text-muted-foreground">
          <Layers className="h-12 w-12 mb-4" />
          <p>No hay categorias registradas.</p>
          <Button className="mt-4" onClick={openCreate}>
            <Plus className="mr-2 h-4 w-4" />
            Crear primera categoria
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {(categories ?? []).map((cat) => (
            <Card key={cat.id} className={!cat.active ? 'opacity-60' : ''}>
              <CardHeader className="flex flex-row items-center justify-between pb-2">
                <CardTitle className="text-base flex items-center gap-2">
                  {cat.icon && <span className="text-lg">{cat.icon}</span>}
                  {cat.name}
                </CardTitle>
                <Badge variant={cat.active ? 'success' : 'secondary'}>
                  {cat.active ? 'Activa' : 'Inactiva'}
                </Badge>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground mb-4">
                  {cat.description || 'Sin descripcion'}
                </p>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => openEdit(cat)}>
                    <Edit className="mr-2 h-3.5 w-3.5" />
                    Editar
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => toggleActive(cat)}
                    disabled={updateMutation.isPending}
                  >
                    <Power className="mr-2 h-3.5 w-3.5" />
                    {cat.active ? 'Desactivar' : 'Activar'}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create/Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!open) closeDialog(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? 'Editar Categoria' : 'Nueva Categoria'}</DialogTitle>
            <DialogDescription>
              {editing ? 'Modifique los datos de la categoria.' : 'Ingrese los datos de la nueva categoria.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-2">
              <label htmlFor="cat-name" className="text-sm font-medium">Nombre</label>
              <Input id="cat-name" placeholder="Ej: Express, Estandar, Nocturno" {...form.register('name')} />
              {form.formState.errors.name && (
                <p className="text-xs text-destructive">{form.formState.errors.name.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="cat-desc" className="text-sm font-medium">Descripcion</label>
              <Input id="cat-desc" placeholder="Descripcion breve de la categoria" {...form.register('description')} />
              {form.formState.errors.description && (
                <p className="text-xs text-destructive">{form.formState.errors.description.message}</p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="cat-icon" className="text-sm font-medium">Icono (opcional)</label>
              <Input id="cat-icon" placeholder="Ej: zap, bus, moon" {...form.register('icon')} />
              {form.formState.errors.icon && (
                <p className="text-xs text-destructive">{form.formState.errors.icon.message}</p>
              )}
            </div>

            {mutationError && (
              <div className="rounded-md border border-destructive bg-destructive/10 p-3 text-sm text-destructive">
                {(mutationError as any)?.response?.data?.detail
                  ?? (mutationError as any)?.response?.data?.message
                  ?? 'Error al guardar la categoria'}
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeDialog}>Cancelar</Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Guardando...
                  </>
                ) : editing ? 'Guardar' : 'Crear'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
