import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Film, ImagePlus, Loader2, Megaphone, Pencil, Plus, X } from 'lucide-react';

import api from '@/lib/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

type Placement = 'HOME_BANNER' | 'TRIPS_BANNER' | 'DRIVER_HOME';

interface Ad {
  id: string;
  title: string;
  advertiser: string;
  imageUrl: string;
  videoUrl: string | null;
  linkUrl: string | null;
  placement: Placement;
  priority: number;
  active: boolean;
  startsAt: string | null;
  endsAt: string | null;
  impressions: number;
  clicks: number;
}

const PLACEMENTS: Record<Placement, string> = {
  HOME_BANNER: 'Pasajero · Inicio',
  TRIPS_BANNER: 'Pasajero · Viajes',
  DRIVER_HOME: 'Conductor · Inicio',
};

interface FormState {
  id?: string;
  title: string;
  advertiser: string;
  imageUrl: string;
  videoUrl: string;
  linkUrl: string;
  placement: Placement;
  priority: string;
  active: boolean;
  startsAt: string;
  endsAt: string;
}

const EMPTY: FormState = {
  title: '',
  advertiser: '',
  imageUrl: '',
  videoUrl: '',
  linkUrl: '',
  placement: 'HOME_BANNER',
  priority: '0',
  active: true,
  startsAt: '',
  endsAt: '',
};

/** First frame (~1 s) of a local video as a JPEG: the banner's poster. */
function videoPoster(file: File): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const done = (fn: () => void) => {
      URL.revokeObjectURL(url);
      fn();
    };
    video.onloadedmetadata = () => {
      video.currentTime = Math.min(1, (video.duration || 2) / 2);
    };
    video.onseeked = () => {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d')?.drawImage(video, 0, 0);
      canvas.toBlob(
        (blob) => done(() => (blob ? resolve(blob) : reject(new Error('No se pudo leer el video')))),
        'image/jpeg',
        0.85,
      );
    };
    video.onerror = () => done(() => reject(new Error('El navegador no pudo abrir el video')));
    video.src = url;
  });
}

/** Quito date (yyyy-mm-dd) → ISO at the start / end of that day. */
const dayIso = (d: string, end: boolean) =>
  d ? new Date(`${d}T${end ? '23:59:59' : '00:00:00'}-05:00`).toISOString() : null;

export function AdsPage() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<FormState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ['ads'],
    queryFn: async () => (await api.get<{ data: Ad[] }>('/ads')).data.data,
  });

  const save = useMutation({
    mutationFn: async (f: FormState) => {
      const body = {
        title: f.title.trim(),
        advertiser: f.advertiser.trim(),
        imageUrl: f.imageUrl,
        videoUrl: f.videoUrl || null,
        linkUrl: f.linkUrl.trim() || null,
        placement: f.placement,
        priority: Number(f.priority) || 0,
        active: f.active,
        startsAt: dayIso(f.startsAt, false),
        endsAt: dayIso(f.endsAt, true),
      };
      if (f.id) await api.patch(`/ads/${f.id}`, body);
      else await api.post('/ads', body);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ads'] });
      setForm(null);
      setError(null);
    },
    onError: (e: unknown) => {
      const d = (e as { response?: { data?: { detail?: string; message?: string | string[] } } }).response?.data;
      setError(d?.detail ?? (Array.isArray(d?.message) ? d?.message.join(', ') : d?.message) ?? 'No se pudo guardar');
    },
  });

  const toggle = useMutation({
    mutationFn: (a: Ad) => api.patch(`/ads/${a.id}`, { active: !a.active }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['ads'] }),
  });

  /** POST /admin/uploads → public URL (/uploads/…). */
  async function uploadFile(file: Blob, name: string): Promise<string> {
    const fd = new FormData();
    fd.append('file', file, name);
    const token = localStorage.getItem('access_token');
    const res = await fetch('/api/v1/admin/uploads', {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: fd,
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).message || `Error ${res.status}`);
    return (await res.json()).url as string;
  }

  async function upload(file: File) {
    if (!form) return;
    setUploading(true);
    setError(null);
    try {
      const url = await uploadFile(file, file.name);
      setForm((f) => (f ? { ...f, imageUrl: url } : f));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo subir la imagen');
    } finally {
      setUploading(false);
    }
  }

  /** Video for the banner: the app shows the image with a play button and opens the video on tap. */
  async function uploadVideo(file: File) {
    if (!form) return;
    if (file.size > 15 * 1024 * 1024) {
      setError('El video supera 15 MB. Usa uno más corto o comprimido.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const videoUrl = await uploadFile(file, file.name);
      // Poster from the video itself unless an image was already chosen.
      let imageUrl = form.imageUrl;
      if (!imageUrl) imageUrl = await uploadFile(await videoPoster(file), 'poster.jpg');
      setForm((f) => (f ? { ...f, videoUrl, imageUrl: f.imageUrl || imageUrl } : f));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo subir el video');
    } finally {
      setUploading(false);
    }
  }

  const edit = (a: Ad) =>
    setForm({
      id: a.id,
      title: a.title,
      advertiser: a.advertiser,
      imageUrl: a.imageUrl,
      videoUrl: a.videoUrl ?? '',
      linkUrl: a.linkUrl ?? '',
      placement: a.placement,
      priority: String(a.priority),
      active: a.active,
      startsAt: a.startsAt?.slice(0, 10) ?? '',
      endsAt: a.endsAt?.slice(0, 10) ?? '',
    });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Publicidad</h1>
          <p className="text-muted-foreground">
            <Megaphone className="mr-1 inline h-4 w-4" />
            Espacios publicitarios en las apps. Imagen horizontal recomendada: 1200 × 400 px. Con video MP4 (≤ 15 MB): el banner muestra la imagen con un botón de play y al tocarlo se abre el video.
          </p>
        </div>
        <Button onClick={() => setForm({ ...EMPTY })}>
          <Plus className="mr-2 h-4 w-4" />
          Nuevo anuncio
        </Button>
      </div>

      <Card>
        <CardContent className="p-0">
          {isLoading ? (
            <div className="flex justify-center p-10">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : !data?.length ? (
            <p className="p-10 text-center text-muted-foreground">
              Aún no hay anuncios. Crea el primero con «Nuevo anuncio».
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50 text-left">
                  <th className="px-4 py-3">Anuncio</th>
                  <th className="px-4 py-3">Ubicación</th>
                  <th className="px-4 py-3">Vigencia</th>
                  <th className="px-4 py-3">Vistas</th>
                  <th className="px-4 py-3">Clics</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {data.map((a) => (
                  <tr key={a.id} className="border-b">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <img src={a.imageUrl} alt="" className="h-10 w-28 rounded object-cover" />
                        <div>
                          <p className="font-medium">
                            {a.title}
                            {a.videoUrl && (
                              <Badge variant="secondary" className="ml-2">
                                <Film className="mr-1 h-3 w-3" />
                                Video
                              </Badge>
                            )}
                          </p>
                          <p className="text-xs text-muted-foreground">{a.advertiser}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3">{PLACEMENTS[a.placement]}</td>
                    <td className="px-4 py-3 text-xs">
                      {a.startsAt ? a.startsAt.slice(0, 10) : 'Desde ya'} →{' '}
                      {a.endsAt ? a.endsAt.slice(0, 10) : 'sin fin'}
                    </td>
                    <td className="px-4 py-3">{a.impressions}</td>
                    <td className="px-4 py-3">
                      {a.clicks}
                      {a.impressions > 0 && (
                        <span className="ml-1 text-xs text-muted-foreground">
                          ({((a.clicks / a.impressions) * 100).toFixed(1)} %)
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <button type="button" onClick={() => toggle.mutate(a)} title="Activar / pausar">
                        <Badge variant={a.active ? 'success' : 'secondary'}>
                          {a.active ? 'Activo' : 'Pausado'}
                        </Badge>
                      </button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button variant="ghost" size="sm" onClick={() => edit(a)} aria-label="Editar">
                        <Pencil className="h-4 w-4" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{form?.id ? 'Editar anuncio' : 'Nuevo anuncio'}</DialogTitle>
            <DialogDescription>
              El anuncio aparece en la app según su ubicación, fechas y prioridad.
            </DialogDescription>
          </DialogHeader>
          {form && (
            <div className="grid gap-3">
              <div>
                {form.imageUrl ? (
                  <img src={form.imageUrl} alt="" className="mb-2 h-28 w-full rounded-md object-cover" />
                ) : (
                  <div className="mb-2 flex h-28 items-center justify-center rounded-md border border-dashed text-sm text-muted-foreground">
                    Sin imagen
                  </div>
                )}
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-primary">
                  {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />}
                  {form.imageUrl ? 'Cambiar imagen' : 'Subir imagen (JPG, PNG o WebP, ≤ 5 MB)'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
                  />
                </label>
              </div>
              <div>
                {form.videoUrl && (
                  <video
                    src={form.videoUrl}
                    poster={form.imageUrl || undefined}
                    controls
                    muted
                    className="mb-2 max-h-56 w-full rounded-md bg-black"
                  />
                )}
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-primary">
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
                    {form.videoUrl ? 'Cambiar video' : 'Subir video (MP4, ≤ 15 MB, opcional)'}
                    <input
                      type="file"
                      accept="video/mp4"
                      className="hidden"
                      onChange={(e) => e.target.files?.[0] && uploadVideo(e.target.files[0])}
                    />
                  </label>
                  {form.videoUrl && (
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-destructive"
                      onClick={() => setForm({ ...form, videoUrl: '' })}
                    >
                      <X className="h-4 w-4" />
                      Quitar video
                    </button>
                  )}
                </div>
              </div>
              <label className="text-sm font-medium">
                Título interno
                <Input value={form.title} maxLength={120} onChange={(e) => setForm({ ...form, title: e.target.value })} />
              </label>
              <label className="text-sm font-medium">
                Anunciante
                <Input
                  value={form.advertiser}
                  maxLength={120}
                  placeholder="Ej.: Cafetería La Ronda"
                  onChange={(e) => setForm({ ...form, advertiser: e.target.value })}
                />
              </label>
              <label className="text-sm font-medium">
                Enlace al tocar (opcional)
                <Input
                  value={form.linkUrl}
                  placeholder="https://… o https://wa.me/5939…"
                  onChange={(e) => setForm({ ...form, linkUrl: e.target.value })}
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-sm font-medium">
                  Ubicación
                  <Select value={form.placement} onValueChange={(v) => setForm({ ...form, placement: v as Placement })}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(PLACEMENTS) as Placement[]).map((p) => (
                        <SelectItem key={p} value={p}>
                          {PLACEMENTS[p]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </label>
                <label className="text-sm font-medium">
                  Prioridad (0–100)
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={form.priority}
                    onChange={(e) => setForm({ ...form, priority: e.target.value })}
                  />
                </label>
                <label className="text-sm font-medium">
                  Desde
                  <Input type="date" value={form.startsAt} onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
                </label>
                <label className="text-sm font-medium">
                  Hasta
                  <Input type="date" value={form.endsAt} onChange={(e) => setForm({ ...form, endsAt: e.target.value })} />
                </label>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
                Activo
              </label>
              {error && <p className="text-sm text-destructive">{error}</p>}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>
              Cancelar
            </Button>
            <Button
              disabled={!form?.title.trim() || !form?.advertiser.trim() || !form?.imageUrl || uploading || save.isPending}
              onClick={() => form && save.mutate(form)}
            >
              {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
