import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Settings,
  Pencil,
  Check,
  X,
  Loader2,
  Plus,
  Trash2,
  CalendarDays,
  ShieldCheck,
  KeyRound,
} from 'lucide-react';

import type { SystemParameter, Holiday } from '@/types';
import api from '@/lib/api';
import { cn, formatDate } from '@/lib/utils';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

// ══════════════════════════════════════════════════════════════════════════════
// TAB 1: System Parameters
// ══════════════════════════════════════════════════════════════════════════════

function SystemParametersTab() {
  const { hasRole } = useAuth();
  const queryClient = useQueryClient();
  const canEdit = hasRole('SUPER_ADMIN');

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');

  const { data: parameters, isLoading } = useQuery({
    queryKey: ['settings', 'parameters'],
    queryFn: async () => {
      const { data } = await api.get<SystemParameter[]>('/settings/parameters');
      return data;
    },
  });

  const updateParam = useMutation({
    mutationFn: async ({ key, value }: { key: string; value: string }) => {
      await api.patch(`/settings/parameters/${key}`, { value });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings', 'parameters'] });
      setEditingKey(null);
    },
  });

  const startEdit = (param: SystemParameter) => {
    setEditingKey(param.key);
    setEditValue(param.value);
  };

  const cancelEdit = () => {
    setEditingKey(null);
    setEditValue('');
  };

  const saveEdit = (key: string) => {
    updateParam.mutate({ key, value: editValue });
  };

  if (isLoading) {
    return (
      <div className="flex h-48 items-center justify-center text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        Cargando parámetros...
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Parámetros del sistema</CardTitle>
      </CardHeader>
      <CardContent>
        {!canEdit && (
          <div className="mb-4 rounded-md bg-yellow-50 px-4 py-3 text-sm text-yellow-800">
            Solo los administradores con rol SUPER_ADMIN pueden editar parámetros.
          </div>
        )}

        <div className="rounded-md border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Clave
                </th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Valor
                </th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Tipo
                </th>
                <th className="px-4 py-3 text-left font-medium text-muted-foreground">
                  Descripción
                </th>
                {canEdit && (
                  <th className="px-4 py-3 text-right font-medium text-muted-foreground">
                    Acciones
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {parameters?.map((param) => (
                <tr key={param.key} className="border-b transition-colors hover:bg-muted/50">
                  <td className="px-4 py-3 font-mono text-xs">{param.key}</td>
                  <td className="px-4 py-3">
                    {editingKey === param.key && param.value.length > 40 ? (
                      // Long text (e.g. BANK_TRANSFER_ACCOUNT): multi-line editor;
                      // Ctrl+Enter saves.
                      <textarea
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        className="min-h-[80px] w-80 rounded-md border border-input bg-background px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                        maxLength={500}
                        autoFocus
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) saveEdit(param.key);
                          if (e.key === 'Escape') cancelEdit();
                        }}
                      />
                    ) : editingKey === param.key ? (
                      <Input
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        className="h-8 w-48"
                        autoFocus
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') saveEdit(param.key);
                          if (e.key === 'Escape') cancelEdit();
                        }}
                      />
                    ) : (
                      <span className="font-medium">{param.value}</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant="secondary">{param.type}</Badge>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {param.description}
                  </td>
                  {canEdit && (
                    <td className="px-4 py-3 text-right">
                      {editingKey === param.key ? (
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={() => saveEdit(param.key)}
                            disabled={updateParam.isPending}
                            aria-label="Guardar"
                          >
                            {updateParam.isPending ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Check className="h-4 w-4 text-green-600" />
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            onClick={cancelEdit}
                            disabled={updateParam.isPending}
                            aria-label="Cancelar"
                          >
                            <X className="h-4 w-4 text-destructive" />
                          </Button>
                        </div>
                      ) : (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          onClick={() => startEdit(param)}
                          aria-label="Editar parámetro"
                        >
                          <Pencil className="h-4 w-4" />
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {parameters?.length === 0 && (
                <tr>
                  <td
                    colSpan={canEdit ? 5 : 4}
                    className="px-4 py-12 text-center text-muted-foreground"
                  >
                    Sin parámetros configurados
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// TAB 2: Holidays
// ══════════════════════════════════════════════════════════════════════════════

const holidaySchema = z.object({
  name: z.string().min(1, 'El nombre es requerido'),
  date: z.string().min(1, 'La fecha es requerida'),
  recurring: z.boolean(),
});

type HolidayFormValues = z.infer<typeof holidaySchema>;

function HolidaysTab() {
  const queryClient = useQueryClient();
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const { data: holidays, isLoading } = useQuery({
    queryKey: ['settings', 'holidays'],
    queryFn: async () => {
      const { data } = await api.get<Holiday[]>('/settings/holidays');
      return data;
    },
  });

  const form = useForm<HolidayFormValues>({
    resolver: zodResolver(holidaySchema),
    defaultValues: { name: '', date: '', recurring: false },
  });

  const createHoliday = useMutation({
    mutationFn: async (values: HolidayFormValues) => {
      await api.post('/settings/holidays', values);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings', 'holidays'] });
      setShowAddDialog(false);
      form.reset();
    },
  });

  const deleteHoliday = useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/settings/holidays/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['settings', 'holidays'] });
      setDeleteId(null);
    },
  });

  // Group holidays by month for a simple calendar-like view
  const sortedHolidays = [...(holidays ?? [])].sort(
    (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
  );

  const groupedByMonth: Record<string, Holiday[]> = {};
  sortedHolidays.forEach((h) => {
    const d = new Date(h.date);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    if (!groupedByMonth[key]) groupedByMonth[key] = [];
    groupedByMonth[key].push(h);
  });

  const monthLabel = (key: string) => {
    const [year, month] = key.split('-');
    const d = new Date(Number(year), Number(month) - 1, 1);
    return d.toLocaleDateString('es-EC', { month: 'long', year: 'numeric' });
  };

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-lg">Días feriados</CardTitle>
          <Button size="sm" onClick={() => setShowAddDialog(true)}>
            <Plus className="mr-2 h-4 w-4" />
            Agregar feriado
          </Button>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex h-48 items-center justify-center text-muted-foreground">
              <Loader2 className="mr-2 h-5 w-5 animate-spin" />
              Cargando feriados...
            </div>
          ) : sortedHolidays.length === 0 ? (
            <div className="flex h-48 items-center justify-center text-muted-foreground">
              <CalendarDays className="mr-2 h-5 w-5" />
              No hay feriados configurados
            </div>
          ) : (
            <div className="space-y-6">
              {Object.entries(groupedByMonth).map(([monthKey, items]) => (
                <div key={monthKey}>
                  <h3 className="mb-3 text-sm font-semibold capitalize text-muted-foreground">
                    {monthLabel(monthKey)}
                  </h3>
                  <div className="space-y-2">
                    {items.map((h) => (
                      <div
                        key={h.id}
                        className="flex items-center justify-between rounded-lg border px-4 py-3 transition-colors hover:bg-muted/50"
                      >
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary/10 text-sm font-bold text-primary">
                            {new Date(h.date).getDate()}
                          </div>
                          <div>
                            <p className="font-medium">{h.name}</p>
                            <p className="text-xs text-muted-foreground">
                              {formatDate(h.date)}
                              {h.recurring && (
                                <span className="ml-2 text-primary">
                                  (recurrente)
                                </span>
                              )}
                            </p>
                          </div>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive hover:text-destructive"
                          onClick={() => setDeleteId(h.id)}
                          aria-label="Eliminar feriado"
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add holiday dialog */}
      <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Agregar feriado</DialogTitle>
            <DialogDescription>
              Configure un nuevo día feriado para el sistema.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={form.handleSubmit((v) => createHoliday.mutate(v))}
            className="space-y-4"
          >
            <div className="space-y-2">
              <label htmlFor="holiday-name" className="text-sm font-medium">
                Nombre
              </label>
              <Input
                id="holiday-name"
                placeholder="Ej: Navidad"
                {...form.register('name')}
              />
              {form.formState.errors.name && (
                <p className="text-xs text-destructive">
                  {form.formState.errors.name.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="holiday-date" className="text-sm font-medium">
                Fecha
              </label>
              <Input id="holiday-date" type="date" {...form.register('date')} />
              {form.formState.errors.date && (
                <p className="text-xs text-destructive">
                  {form.formState.errors.date.message}
                </p>
              )}
            </div>

            <div className="flex items-center gap-3">
              <input
                type="checkbox"
                id="holiday-recurring"
                className="h-4 w-4 rounded border-gray-300"
                {...form.register('recurring')}
              />
              <label htmlFor="holiday-recurring" className="text-sm font-medium">
                Se repite cada año
              </label>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setShowAddDialog(false);
                  form.reset();
                }}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={createHoliday.isPending}>
                {createHoliday.isPending ? (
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

      {/* Delete confirmation dialog */}
      <Dialog
        open={!!deleteId}
        onOpenChange={(open) => {
          if (!open) setDeleteId(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Eliminar feriado</DialogTitle>
            <DialogDescription>
              Esta acción no se puede deshacer. El feriado será eliminado del
              sistema.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setDeleteId(null)}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={() => deleteId && deleteHoliday.mutate(deleteId)}
              disabled={deleteHoliday.isPending}
            >
              {deleteHoliday.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Eliminando...
                </>
              ) : (
                'Eliminar'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// TAB 3: My Account
// ══════════════════════════════════════════════════════════════════════════════

const passwordSchema = z
  .object({
    currentPassword: z
      .string()
      .min(6, 'La contraseña actual debe tener al menos 6 caracteres'),
    newPassword: z
      .string()
      .min(8, 'La nueva contraseña debe tener al menos 8 caracteres'),
    confirmPassword: z.string(),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Las contraseñas no coinciden',
    path: ['confirmPassword'],
  });

type PasswordFormValues = z.infer<typeof passwordSchema>;

function MyAccountTab() {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  // Password form
  const passwordForm = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const changePassword = useMutation({
    mutationFn: async (values: PasswordFormValues) => {
      await api.post('/auth/change-password', {
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
    },
    onSuccess: () => {
      passwordForm.reset();
    },
  });

  // 2FA toggle
  const toggle2FA = useMutation({
    mutationFn: async (enabled: boolean) => {
      if (enabled) {
        await api.post('/auth/2fa/enable');
      } else {
        await api.post('/auth/2fa/disable');
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['auth', 'me'] });
    },
  });

  return (
    <div className="space-y-6">
      {/* Account info */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Mi cuenta</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div>
            <p className="text-xs text-muted-foreground">Nombre</p>
            <p className="font-medium">{user?.name ?? '-'}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Correo electrónico</p>
            <p className="font-medium">{user?.email ?? '-'}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">Rol</p>
            <Badge variant="secondary">{user?.role ?? '-'}</Badge>
          </div>
        </CardContent>
      </Card>

      {/* Change password */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <KeyRound className="h-5 w-5" />
            Cambiar contraseña
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={passwordForm.handleSubmit((v) => changePassword.mutate(v))}
            className="max-w-md space-y-4"
          >
            {changePassword.isSuccess && (
              <div className="rounded-md bg-green-50 px-4 py-3 text-sm text-green-800">
                Contraseña actualizada exitosamente.
              </div>
            )}
            {changePassword.isError && (
              <div className="rounded-md bg-destructive/10 px-4 py-3 text-sm text-destructive">
                Error al cambiar la contraseña. Verifique su contraseña actual.
              </div>
            )}

            <div className="space-y-2">
              <label htmlFor="currentPassword" className="text-sm font-medium">
                Contraseña actual
              </label>
              <Input
                id="currentPassword"
                type="password"
                {...passwordForm.register('currentPassword')}
              />
              {passwordForm.formState.errors.currentPassword && (
                <p className="text-xs text-destructive">
                  {passwordForm.formState.errors.currentPassword.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="newPassword" className="text-sm font-medium">
                Nueva contraseña
              </label>
              <Input
                id="newPassword"
                type="password"
                {...passwordForm.register('newPassword')}
              />
              {passwordForm.formState.errors.newPassword && (
                <p className="text-xs text-destructive">
                  {passwordForm.formState.errors.newPassword.message}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <label htmlFor="confirmPassword" className="text-sm font-medium">
                Confirmar contraseña
              </label>
              <Input
                id="confirmPassword"
                type="password"
                {...passwordForm.register('confirmPassword')}
              />
              {passwordForm.formState.errors.confirmPassword && (
                <p className="text-xs text-destructive">
                  {passwordForm.formState.errors.confirmPassword.message}
                </p>
              )}
            </div>

            <Button type="submit" disabled={changePassword.isPending}>
              {changePassword.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Guardando...
                </>
              ) : (
                'Cambiar contraseña'
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* 2FA toggle */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <ShieldCheck className="h-5 w-5" />
            Autenticación de dos factores (2FA)
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center justify-between rounded-lg border px-4 py-3">
            <div>
              <p className="font-medium">
                {user?.twoFactorEnabled
                  ? '2FA está activado'
                  : '2FA está desactivado'}
              </p>
              <p className="text-sm text-muted-foreground">
                {user?.twoFactorEnabled
                  ? 'Tu cuenta está protegida con autenticación de dos factores.'
                  : 'Activa 2FA para añadir una capa extra de seguridad a tu cuenta.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={user?.twoFactorEnabled ?? false}
              aria-label="Activar autenticación de dos factores"
              disabled={toggle2FA.isPending}
              onClick={() => toggle2FA.mutate(!user?.twoFactorEnabled)}
              className={cn(
                'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
                user?.twoFactorEnabled ? 'bg-primary' : 'bg-input',
              )}
            >
              <span
                className={cn(
                  'pointer-events-none block h-5 w-5 rounded-full bg-background shadow-lg ring-0 transition-transform',
                  user?.twoFactorEnabled ? 'translate-x-5' : 'translate-x-0',
                )}
              />
            </button>
          </div>
          {toggle2FA.isPending && (
            <p className="mt-2 text-xs text-muted-foreground">
              <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />
              Actualizando...
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// Main Page
// ══════════════════════════════════════════════════════════════════════════════

export function SettingsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Configuración</h1>
        <p className="text-muted-foreground">
          <Settings className="mr-1 inline h-4 w-4" />
          Parámetros del sistema, feriados y cuenta
        </p>
      </div>

      <Tabs defaultValue="parameters">
        <TabsList>
          <TabsTrigger value="parameters">
            <Settings className="mr-2 h-4 w-4" />
            Parámetros
          </TabsTrigger>
          <TabsTrigger value="holidays">
            <CalendarDays className="mr-2 h-4 w-4" />
            Feriados
          </TabsTrigger>
          <TabsTrigger value="account">
            <KeyRound className="mr-2 h-4 w-4" />
            Mi cuenta
          </TabsTrigger>
        </TabsList>

        <TabsContent value="parameters">
          <SystemParametersTab />
        </TabsContent>
        <TabsContent value="holidays">
          <HolidaysTab />
        </TabsContent>
        <TabsContent value="account">
          <MyAccountTab />
        </TabsContent>
      </Tabs>
    </div>
  );
}
