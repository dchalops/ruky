import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2, AlertTriangle } from 'lucide-react';
import api from '@/lib/api';
import type { Schedule, ScheduleException } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

/* ---------- Schema ---------- */

const exceptionSchema = z.object({
  date: z.string().min(1, 'La fecha es requerida'),
  reason: z
    .string()
    .min(3, 'El motivo debe tener al menos 3 caracteres')
    .max(500, 'Maximo 500 caracteres'),
});

type ExceptionFormData = z.infer<typeof exceptionSchema>;

/* ---------- Props ---------- */

interface ScheduleExceptionsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schedule: Schedule | null;
}

/* ---------- Component ---------- */

export function ScheduleExceptionsModal({
  open,
  onOpenChange,
  schedule,
}: ScheduleExceptionsModalProps) {
  const queryClient = useQueryClient();

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<ExceptionFormData>({
    resolver: zodResolver(exceptionSchema),
    defaultValues: {
      date: '',
      reason: '',
    },
  });

  const mutation = useMutation({
    mutationFn: async (data: ExceptionFormData) => {
      if (!schedule) throw new Error('Schedule not provided');
      const res = await api.post<ScheduleException>(
        `/schedules/${schedule.id}/exceptions`,
        {
          date: data.date,
          reason: data.reason,
        },
      );
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['route-schedules', schedule?.routeId],
      });
      queryClient.invalidateQueries({
        queryKey: ['schedule-exceptions', schedule?.id],
      });
      reset();
      onOpenChange(false);
    },
  });

  const onSubmit = (data: ExceptionFormData) => {
    mutation.mutate(data);
  };

  const handleClose = (isOpen: boolean) => {
    if (!isOpen) {
      reset();
      mutation.reset();
    }
    onOpenChange(isOpen);
  };

  const DAY_LABELS: Record<number, string> = {
    1: 'Lunes',
    2: 'Martes',
    3: 'Miercoles',
    4: 'Jueves',
    5: 'Viernes',
    6: 'Sabado',
    7: 'Domingo',
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-yellow-600" />
            Cancelar horario
          </DialogTitle>
          <DialogDescription>
            {schedule ? (
              <>
                Cancelar la salida del{' '}
                <strong>
                  {DAY_LABELS[schedule.dayOfWeek] ?? schedule.dayOfWeek}
                </strong>{' '}
                a las <strong>{schedule.departureTime}</strong> para una fecha
                especifica.
                {schedule.vehiclePlate && (
                  <>
                    {' '}
                    Vehiculo: <strong>{schedule.vehiclePlate}</strong>
                  </>
                )}
                {schedule.driverName && (
                  <>
                    {' '}
                    | Conductor: <strong>{schedule.driverName}</strong>
                  </>
                )}
              </>
            ) : (
              'Cargando informacion del horario...'
            )}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="exception-date" className="text-sm font-medium">
              Fecha a cancelar
            </label>
            <Input
              id="exception-date"
              type="date"
              {...register('date')}
            />
            {errors.date && (
              <p className="text-xs text-destructive">{errors.date.message}</p>
            )}
          </div>

          <div className="space-y-2">
            <label htmlFor="exception-reason" className="text-sm font-medium">
              Motivo de la cancelacion
            </label>
            <Input
              id="exception-reason"
              placeholder="Ej: Mantenimiento del vehiculo, condiciones climaticas..."
              {...register('reason')}
            />
            {errors.reason && (
              <p className="text-xs text-destructive">
                {errors.reason.message}
              </p>
            )}
          </div>

          {mutation.isError && (
            <div className="rounded-md border border-destructive bg-destructive/10 p-3 text-sm text-destructive">
              {(mutation.error as any)?.response?.data?.message ??
                'Error al registrar la excepcion'}
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => handleClose(false)}
              disabled={mutation.isPending}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={mutation.isPending || !schedule}
            >
              {mutation.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Procesando...
                </>
              ) : (
                'Confirmar cancelacion'
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
