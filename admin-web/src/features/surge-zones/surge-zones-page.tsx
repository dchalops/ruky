import { useState, useRef, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, MapPin, Plus, Pencil, Trash2, Power, PowerOff } from 'lucide-react';

import { mapboxgl, OSM_STYLE, QUITO_CENTER, DEFAULT_ZOOM } from '@/lib/mapbox';
import api from '@/lib/api';
import type { SurgeZone } from '@/types';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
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

/* ---------- Constants ---------- */


const DAY_LABELS = ['Dom', 'Lun', 'Mar', 'Mie', 'Jue', 'Vie', 'Sab'];

function multiplierColor(m: number): string {
  if (m <= 1.5) return '#22c55e'; // green
  if (m <= 2.0) return '#eab308'; // yellow
  if (m <= 3.0) return '#f97316'; // orange
  return '#ef4444'; // red
}

function multiplierFillColor(m: number): string {
  if (m <= 1.5) return 'rgba(34,197,94,0.2)';
  if (m <= 2.0) return 'rgba(234,179,8,0.2)';
  if (m <= 3.0) return 'rgba(249,115,22,0.2)';
  return 'rgba(239,68,68,0.2)';
}

/* ---------- Component ---------- */

export function SurgeZonesPage() {
  const queryClient = useQueryClient();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [editingZone, setEditingZone] = useState<SurgeZone | null>(null);
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);

  // Drawing state
  const [isDrawing, setIsDrawing] = useState(false);
  const [drawPoints, setDrawPoints] = useState<[number, number][]>([]);
  const drawPointsRef = useRef<[number, number][]>([]);
  const drawMarkersRef = useRef<mapboxgl.Marker[]>([]);

  // Form state
  const [formName, setFormName] = useState('');
  const [formMultiplier, setFormMultiplier] = useState(1.5);
  const [formActiveFrom, setFormActiveFrom] = useState('06:00');
  const [formActiveTo, setFormActiveTo] = useState('22:00');
  const [formActiveDays, setFormActiveDays] = useState<number[]>([1, 2, 3, 4, 5]);

  /* ---------- Queries ---------- */

  const { data: zones = [], isLoading } = useQuery<SurgeZone[]>({
    queryKey: ['surge-zones'],
    queryFn: async () => {
      const res = await api.get<SurgeZone[]>('/surge-zones');
      return res.data;
    },
  });

  /* ---------- Mutations ---------- */

  const createMutation = useMutation({
    mutationFn: async (data: Omit<SurgeZone, 'id' | 'createdAt'>) => {
      const res = await api.post('/surge-zones', data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['surge-zones'] });
      _resetFormAndClose();
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, ...data }: Partial<SurgeZone> & { id: string }) => {
      const res = await api.put(`/surge-zones/${id}`, data);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['surge-zones'] });
      _resetFormAndClose();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/surge-zones/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['surge-zones'] });
      setDeleteId(null);
    },
  });

  const toggleMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      await api.patch(`/surge-zones/${id}`, { isActive });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['surge-zones'] });
    },
  });

  /* ---------- Map initialization ---------- */

  useEffect(() => {
    if (!containerRef.current) return;

    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: OSM_STYLE,
      center: QUITO_CENTER,
      zoom: DEFAULT_ZOOM,
    });

    map.addControl(new mapboxgl.NavigationControl(), 'top-right');

    map.on('load', () => {
      mapRef.current = map;
    });

    map.on('click', (e) => {
      if (!drawPointsRef.current) return;
      // Only handle if drawing is active (checked inside handler)
      _handleMapClick(e.lngLat.lng, e.lngLat.lat, map);
    });

    const observer = new ResizeObserver(() => map.resize());
    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- Draw zones on map ---------- */

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) {
      // Wait for map to load
      const handler = () => _renderZonesOnMap(zones);
      mapRef.current?.on('load', handler);
      return;
    }
    _renderZonesOnMap(zones);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zones]);

  function _renderZonesOnMap(zonesToRender: SurgeZone[]) {
    const map = mapRef.current;
    if (!map) return;

    // Remove old zone layers/sources
    zonesToRender.forEach(() => {}); // noop — remove by prefix below

    // Clear existing zone layers
    const style = map.getStyle();
    if (style?.layers) {
      style.layers.forEach((layer) => {
        if (layer.id.startsWith('zone-fill-') || layer.id.startsWith('zone-border-')) {
          if (map.getLayer(layer.id)) map.removeLayer(layer.id);
        }
      });
    }
    if (style?.sources) {
      Object.keys(style.sources).forEach((srcId) => {
        if (srcId.startsWith('zone-src-')) {
          if (map.getSource(srcId)) map.removeSource(srcId);
        }
      });
    }

    // Add zones
    zonesToRender.forEach((zone) => {
      const srcId = `zone-src-${zone.id}`;
      const fillId = `zone-fill-${zone.id}`;
      const borderId = `zone-border-${zone.id}`;

      map.addSource(srcId, {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: { name: zone.name, multiplier: zone.multiplier },
          geometry: zone.geometry,
        },
      });

      map.addLayer({
        id: fillId,
        type: 'fill',
        source: srcId,
        paint: {
          'fill-color': zone.isActive
            ? multiplierFillColor(zone.multiplier)
            : 'rgba(156,163,175,0.15)',
          'fill-opacity': selectedZoneId === zone.id ? 0.5 : 0.3,
        },
      });

      map.addLayer({
        id: borderId,
        type: 'line',
        source: srcId,
        paint: {
          'line-color': zone.isActive
            ? multiplierColor(zone.multiplier)
            : '#9ca3af',
          'line-width': selectedZoneId === zone.id ? 3 : 1.5,
        },
      });
    });
  }

  /* ---------- Drawing logic ---------- */

  const isDrawingRef = useRef(false);
  isDrawingRef.current = isDrawing;

  function _handleMapClick(lng: number, lat: number, map: mapboxgl.Map) {
    if (!isDrawingRef.current) return;

    const next: [number, number][] = [...drawPointsRef.current, [lng, lat]];
    drawPointsRef.current = next;
    setDrawPoints(next);

    // Add vertex marker
    const el = document.createElement('div');
    el.className = 'w-3 h-3 rounded-full bg-blue-500 border-2 border-white shadow';
    const marker = new mapboxgl.Marker({ element: el })
      .setLngLat([lng, lat])
      .addTo(map);
    drawMarkersRef.current.push(marker);

    // Update preview polygon
    _updateDrawPreview(next, map);
  }

  function _updateDrawPreview(points: [number, number][], map: mapboxgl.Map) {
    const srcId = 'draw-preview-src';
    const fillId = 'draw-preview-fill';
    const lineId = 'draw-preview-line';

    const closed = points.length >= 3 ? [...points, points[0]] : points;
    const geojson: GeoJSON.Feature = {
      type: 'Feature',
      properties: {},
      geometry:
        points.length >= 3
          ? { type: 'Polygon', coordinates: [closed] }
          : { type: 'LineString', coordinates: points },
    };

    const source = map.getSource(srcId) as mapboxgl.GeoJSONSource | undefined;
    if (source) {
      source.setData(geojson);
    } else {
      map.addSource(srcId, { type: 'geojson', data: geojson });
      if (points.length >= 3) {
        map.addLayer({
          id: fillId,
          type: 'fill',
          source: srcId,
          paint: { 'fill-color': 'rgba(59,130,246,0.2)' },
        });
      }
      map.addLayer({
        id: lineId,
        type: 'line',
        source: srcId,
        paint: { 'line-color': '#3b82f6', 'line-width': 2, 'line-dasharray': [2, 2] },
      });
    }
  }

  function _clearDrawPreview() {
    const map = mapRef.current;
    if (!map) return;

    if (map.getLayer('draw-preview-fill')) map.removeLayer('draw-preview-fill');
    if (map.getLayer('draw-preview-line')) map.removeLayer('draw-preview-line');
    if (map.getSource('draw-preview-src')) map.removeSource('draw-preview-src');

    drawMarkersRef.current.forEach((m) => m.remove());
    drawMarkersRef.current = [];
    drawPointsRef.current = [];
    setDrawPoints([]);
  }

  /* ---------- Form actions ---------- */

  function _openCreate() {
    setEditingZone(null);
    setFormName('');
    setFormMultiplier(1.5);
    setFormActiveFrom('06:00');
    setFormActiveTo('22:00');
    setFormActiveDays([1, 2, 3, 4, 5]);
    setIsDrawing(true);
    _clearDrawPreview();
    setDialogOpen(true);
  }

  function _openEdit(zone: SurgeZone) {
    setEditingZone(zone);
    setFormName(zone.name);
    setFormMultiplier(zone.multiplier);
    setFormActiveFrom(zone.activeFrom);
    setFormActiveTo(zone.activeTo);
    setFormActiveDays([...zone.activeDays]);
    setIsDrawing(false);
    _clearDrawPreview();
    setDialogOpen(true);

    // Highlight on map
    setSelectedZoneId(zone.id);

    // Fly to zone center
    const coords = zone.geometry.coordinates[0];
    if (coords.length > 0 && mapRef.current) {
      const avgLng = coords.reduce((s, c) => s + c[0], 0) / coords.length;
      const avgLat = coords.reduce((s, c) => s + c[1], 0) / coords.length;
      mapRef.current.flyTo({ center: [avgLng, avgLat], zoom: 14 });
    }
  }

  function _resetFormAndClose() {
    setDialogOpen(false);
    setEditingZone(null);
    setSelectedZoneId(null);
    setIsDrawing(false);
    _clearDrawPreview();
  }

  function _handleSubmit() {
    if (editingZone) {
      updateMutation.mutate({
        id: editingZone.id,
        name: formName,
        multiplier: formMultiplier,
        activeFrom: formActiveFrom,
        activeTo: formActiveTo,
        activeDays: formActiveDays,
      });
    } else {
      if (drawPoints.length < 3) return;
      const closed = [...drawPoints, drawPoints[0]];
      const geometry: GeoJSON.Polygon = {
        type: 'Polygon',
        coordinates: [closed],
      };

      createMutation.mutate({
        name: formName,
        geometry,
        multiplier: formMultiplier,
        activeFrom: formActiveFrom,
        activeTo: formActiveTo,
        activeDays: formActiveDays,
        isActive: true,
      });
    }
  }

  function _toggleDay(day: number) {
    setFormActiveDays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day].sort(),
    );
  }

  /* ---------- Render ---------- */

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            Zonas de tarifa dinamica
          </h1>
          <p className="text-muted-foreground">
            <MapPin className="mr-1 inline h-4 w-4" />
            Configuracion de zonas de multiplicador de tarifa
          </p>
        </div>
        <Button onClick={_openCreate}>
          <Plus className="mr-2 h-4 w-4" />
          Crear zona
        </Button>
      </div>

      {/* Main layout */}
      <div className="grid gap-6 lg:grid-cols-[350px_1fr]">
        {/* Left panel: zone list */}
        <Card className="max-h-[700px] overflow-y-auto">
          <CardHeader>
            <CardTitle className="text-lg">Zonas ({zones.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {isLoading ? (
              <div className="flex h-32 items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : zones.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No hay zonas configuradas
              </p>
            ) : (
              zones.map((zone) => (
                <div
                  key={zone.id}
                  className={`rounded-lg border p-3 transition-colors cursor-pointer ${
                    selectedZoneId === zone.id
                      ? 'border-blue-500 bg-blue-50'
                      : 'hover:bg-muted/50'
                  }`}
                  onClick={() => {
                    setSelectedZoneId(zone.id);
                    const coords = zone.geometry.coordinates[0];
                    if (coords.length > 0 && mapRef.current) {
                      const avgLng = coords.reduce((s, c) => s + c[0], 0) / coords.length;
                      const avgLat = coords.reduce((s, c) => s + c[1], 0) / coords.length;
                      mapRef.current.flyTo({ center: [avgLng, avgLat], zoom: 14 });
                    }
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{zone.name}</span>
                    <Badge
                      style={{
                        backgroundColor: zone.isActive
                          ? multiplierColor(zone.multiplier)
                          : '#9ca3af',
                        color: '#fff',
                      }}
                    >
                      x{zone.multiplier.toFixed(1)}
                    </Badge>
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {zone.activeFrom} - {zone.activeTo}
                    <span className="mx-1">|</span>
                    {zone.activeDays.map((d) => DAY_LABELS[d]).join(', ')}
                  </div>
                  <div className="mt-2 flex gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      onClick={(e) => {
                        e.stopPropagation();
                        _openEdit(zone);
                      }}
                      aria-label="Editar"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleMutation.mutate({
                          id: zone.id,
                          isActive: !zone.isActive,
                        });
                      }}
                      aria-label={zone.isActive ? 'Desactivar' : 'Activar'}
                    >
                      {zone.isActive ? (
                        <Power className="h-3.5 w-3.5 text-green-600" />
                      ) : (
                        <PowerOff className="h-3.5 w-3.5 text-muted-foreground" />
                      )}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDeleteId(zone.id);
                      }}
                      aria-label="Eliminar"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        {/* Right panel: map */}
        <Card>
          <CardContent className="p-0">
            <div className="relative h-[650px] w-full overflow-hidden rounded-lg">
              <div ref={containerRef} className="h-full w-full" />
              {isDrawing && (
                <div className="pointer-events-none absolute left-3 top-3">
                  <Badge variant="default">
                    Dibujando zona ({drawPoints.length} vertices)
                  </Badge>
                </div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Create/Edit dialog */}
      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!open) _resetFormAndClose(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingZone ? 'Editar zona' : 'Crear zona de surge'}
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            {/* Name */}
            <div className="space-y-2">
              <label htmlFor="zone-name" className="text-sm font-medium">
                Nombre
              </label>
              <Input
                id="zone-name"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="Ej: Zona Aeropuerto"
              />
            </div>

            {/* Multiplier */}
            <div className="space-y-2">
              <label className="text-sm font-medium">
                Multiplicador:{' '}
                <span
                  className="font-bold"
                  style={{ color: multiplierColor(formMultiplier) }}
                >
                  x{formMultiplier.toFixed(1)}
                </span>
              </label>
              <input
                type="range"
                min={1.0}
                max={5.0}
                step={0.1}
                value={formMultiplier}
                onChange={(e) => setFormMultiplier(Number(e.target.value))}
                className="w-full accent-blue-600"
              />
              <div className="flex justify-between text-[10px] text-muted-foreground">
                <span>1.0x</span>
                <span>5.0x</span>
              </div>
            </div>

            {/* Active hours */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="active-from" className="text-xs text-muted-foreground">
                  Desde
                </label>
                <Input
                  id="active-from"
                  type="time"
                  value={formActiveFrom}
                  onChange={(e) => setFormActiveFrom(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="active-to" className="text-xs text-muted-foreground">
                  Hasta
                </label>
                <Input
                  id="active-to"
                  type="time"
                  value={formActiveTo}
                  onChange={(e) => setFormActiveTo(e.target.value)}
                />
              </div>
            </div>

            {/* Active days */}
            <div className="space-y-2">
              <label className="text-sm font-medium">Dias activos</label>
              <div className="flex gap-1">
                {DAY_LABELS.map((label, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => _toggleDay(i)}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      formActiveDays.includes(i)
                        ? 'bg-blue-600 text-white'
                        : 'bg-muted text-muted-foreground hover:bg-muted/80'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Drawing instructions (create only) */}
            {!editingZone && (
              <div className="rounded-md border p-3">
                <p className="text-xs text-muted-foreground">
                  {isDrawing
                    ? `Haz clic en el mapa para agregar vertices del poligono. Necesitas al menos 3 puntos. Vertices actuales: ${drawPoints.length}`
                    : 'Haz clic en "Dibujar en mapa" para empezar a trazar la zona.'}
                </p>
                {!isDrawing && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    onClick={() => {
                      setIsDrawing(true);
                      _clearDrawPreview();
                    }}
                  >
                    Dibujar en mapa
                  </Button>
                )}
                {isDrawing && drawPoints.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    onClick={() => {
                      _clearDrawPreview();
                    }}
                  >
                    Limpiar vertices
                  </Button>
                )}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={_resetFormAndClose}>
              Cancelar
            </Button>
            <Button
              onClick={_handleSubmit}
              disabled={
                !formName.trim() ||
                formActiveDays.length === 0 ||
                (!editingZone && drawPoints.length < 3) ||
                createMutation.isPending ||
                updateMutation.isPending
              }
            >
              {createMutation.isPending || updateMutation.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Guardando...
                </>
              ) : editingZone ? (
                'Actualizar'
              ) : (
                'Crear zona'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <AlertDialog open={!!deleteId} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Eliminar zona</AlertDialogTitle>
            <AlertDialogDescription>
              Esta accion no se puede deshacer. La zona de surge sera eliminada
              permanentemente.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteId && deleteMutation.mutate(deleteId)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleteMutation.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : null}
              Eliminar
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
