import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Loader2, Lock, RotateCcw, ScanFace } from 'lucide-react';
import api from '@/lib/api';
import { formatDateTime } from '@/lib/utils';
import { RequirePermission } from '@/components/ui/require-permission';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

interface FaceStatus {
  userId: string;
  enrolled: boolean;
  enrolledAt: string | null;
  lastVerifiedAt: string | null;
  locked: boolean;
  lockedSeconds: number;
  photo: string | null;
}

function errorText(error: unknown): string {
  const data = (error as { response?: { data?: { detail?: unknown } } })?.response?.data;
  return typeof data?.detail === 'string' ? data.detail : 'No se pudo completar la acción.';
}

/**
 * Face login ("Rostro de acceso"): the app users sign in with their face
 * instead of an SMS code. Shows the enrollment photo (for drivers, compare it
 * with the ID card during KYC) and lets ADMIN/SUPER_ADMIN reset it so the next
 * sign-in enrolls the face again (e.g. new phone, user no longer recognised,
 * account locked after 5 failed attempts).
 */
export function FaceLoginCard({ userId, kycHint = false }: { userId: string; kycHint?: boolean }) {
  const queryClient = useQueryClient();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const queryKey = ['user-face', userId];

  const { data, isLoading, isError, error } = useQuery<FaceStatus>({
    queryKey,
    queryFn: async () => (await api.get(`/users/${userId}/face`)).data,
    enabled: !!userId,
    retry: 1,
  });

  const reset = useMutation({
    mutationFn: async () => (await api.delete(`/users/${userId}/face`)).data,
    onSuccess: () => {
      setConfirmOpen(false);
      setMessage({ ok: true, text: 'Rostro restablecido. El próximo inicio de sesión en la app lo registrará de nuevo.' });
      queryClient.invalidateQueries({ queryKey });
    },
    onError: (e) => {
      setConfirmOpen(false);
      setMessage({ ok: false, text: errorText(e) });
    },
  });

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <ScanFace className="h-4 w-4" />
          Rostro de acceso
        </CardTitle>
        {data?.enrolled || data?.locked ? (
          <RequirePermission action="users.face_reset">
            <Button variant="outline" size="sm" onClick={() => setConfirmOpen(true)} disabled={reset.isPending}>
              {reset.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-2 h-4 w-4" />}
              Restablecer rostro
            </Button>
          </RequirePermission>
        ) : null}
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Cargando…
          </div>
        ) : isError ? (
          <p className="text-sm text-destructive">{errorText(error)}</p>
        ) : data ? (
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            {data.photo ? (
              <img
                src={data.photo}
                alt="Foto de registro del rostro"
                className="h-40 w-32 flex-shrink-0 rounded-md border object-cover"
              />
            ) : (
              <div className="flex h-40 w-32 flex-shrink-0 items-center justify-center rounded-md border border-dashed text-muted-foreground">
                <ScanFace className="h-10 w-10" />
              </div>
            )}
            <dl className="grid flex-1 grid-cols-1 gap-y-3 text-sm sm:grid-cols-2 sm:gap-x-6">
              <div>
                <dt className="text-muted-foreground">Estado</dt>
                <dd className="mt-1 flex flex-wrap gap-2">
                  {data.enrolled ? <Badge variant="success">Registrado</Badge> : <Badge variant="secondary">Sin registrar</Badge>}
                  {data.locked ? (
                    <Badge variant="destructive" className="gap-1">
                      <Lock className="h-3 w-3" /> Bloqueado {Math.ceil(data.lockedSeconds / 60)} min
                    </Badge>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Registrado el</dt>
                <dd className="mt-1">{data.enrolledAt ? formatDateTime(data.enrolledAt) : '—'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Último acceso con rostro</dt>
                <dd className="mt-1">{data.lastVerifiedAt ? formatDateTime(data.lastVerifiedAt) : '—'}</dd>
              </div>
              <div className="sm:col-span-2 text-xs text-muted-foreground">
                {data.enrolled
                  ? kycHint
                    ? 'Compara esta foto con la cédula y la selfie de los documentos KYC antes de aprobar al conductor.'
                    : 'El usuario inicia sesión en la app con este rostro.'
                  : 'Se registrará automáticamente la próxima vez que inicie sesión en la app.'}
              </div>
            </dl>
          </div>
        ) : null}
        {message ? (
          <p className={`mt-4 text-sm ${message.ok ? 'text-green-700' : 'text-destructive'}`}>{message.text}</p>
        ) : null}
      </CardContent>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>¿Restablecer el rostro?</AlertDialogTitle>
            <AlertDialogDescription>
              Se borra el rostro registrado y se quita el bloqueo por intentos fallidos. Quien inicie sesión con este
              número en la app registrará su rostro de nuevo, así que hazlo solo después de confirmar la identidad del
              usuario (por ejemplo, con su cédula).
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={() => reset.mutate()}>Restablecer</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}
