import { useState, useRef, useEffect, useCallback } from 'react';
import { mapboxgl, OSM_STYLE, QUITO_CENTER, DEFAULT_ZOOM, directionsUrl } from '@/lib/mapbox';
import type { RouteStop } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  MousePointerClick,
  MapPin,
  Undo2,
  Trash2,
  GripVertical,
} from 'lucide-react';

/* ---------- Types ---------- */

interface RouteEditorProps {
  initialPolyline?: GeoJSON.LineString;
  initialStops?: RouteStop[];
  onChange: (polyline: GeoJSON.LineString | null, stops: RouteStop[]) => void;
}

type EditorMode = 'draw' | 'stop';

interface Waypoint {
  lng: number;
  lat: number;
}


const ROUTE_SOURCE = 'route-line-src';
const ROUTE_LAYER = 'route-line-layer';
const CLICKABLE_LAYER = 'route-click-layer';

/* ---------- Helpers ---------- */

function buildCoordinateString(waypoints: Waypoint[]): string {
  return waypoints.map((w) => `${w.lng},${w.lat}`).join(';');
}

async function fetchDirections(
  waypoints: Waypoint[],
): Promise<GeoJSON.LineString | null> {
  if (waypoints.length < 2) return null;
  const coords = buildCoordinateString(waypoints);
  const res = await fetch(directionsUrl(coords));
  if (!res.ok) return null;
  const json = await res.json();
  const route = json.routes?.[0];
  if (!route) return null;
  return route.geometry as GeoJSON.LineString;
}

function pointOnLine(
  polyline: GeoJSON.LineString,
  lng: number,
  lat: number,
): { lng: number; lat: number; segmentIndex: number } | null {
  const coords = polyline.coordinates;
  let bestDist = Infinity;
  let bestPoint = { lng, lat, segmentIndex: 0 };

  for (let i = 0; i < coords.length - 1; i++) {
    const [ax, ay] = coords[i];
    const [bx, by] = coords[i + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq === 0 ? 0 : ((lng - ax) * dx + (lat - ay) * dy) / lenSq;
    t = Math.max(0, Math.min(1, t));
    const px = ax + t * dx;
    const py = ay + t * dy;
    const dist = Math.hypot(lng - px, lat - py);
    if (dist < bestDist) {
      bestDist = dist;
      bestPoint = { lng: px, lat: py, segmentIndex: i };
    }
  }
  return bestPoint;
}

function generateStopId(): string {
  return `stop-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ---------- Component ---------- */

export function RouteEditor({
  initialPolyline,
  initialStops,
  onChange,
}: RouteEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<Map<string, mapboxgl.Marker>>(new Map());
  const waypointMarkersRef = useRef<mapboxgl.Marker[]>([]);

  const [mode, setMode] = useState<EditorMode>('draw');
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [polyline, setPolyline] = useState<GeoJSON.LineString | null>(
    initialPolyline ?? null,
  );
  const [stops, setStops] = useState<RouteStop[]>(initialStops ?? []);
  const [pendingStop, setPendingStop] = useState<{
    lng: number;
    lat: number;
    segmentIndex: number;
  } | null>(null);
  const [pendingName, setPendingName] = useState('');
  const [pendingRadius, setPendingRadius] = useState(200);
  const [isFetching, setIsFetching] = useState(false);

  // Keep latest refs for callbacks
  const stopsRef = useRef(stops);
  stopsRef.current = stops;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const polylineRef = useRef(polyline);
  polylineRef.current = polyline;
  const waypointsRef = useRef(waypoints);
  waypointsRef.current = waypoints;

  /* ---------- Notify parent ---------- */
  useEffect(() => {
    onChange(polyline, stops);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polyline, stops]);

  /* ---------- Initialize map ---------- */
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

      // Route polyline source + visible layer
      map.addSource(ROUTE_SOURCE, {
        type: 'geojson',
        data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } },
      });

      map.addLayer({
        id: ROUTE_LAYER,
        type: 'line',
        source: ROUTE_SOURCE,
        paint: {
          'line-color': '#3b82f6',
          'line-width': 5,
          'line-opacity': 0.85,
        },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      });

      // Invisible wider click target layer
      map.addLayer({
        id: CLICKABLE_LAYER,
        type: 'line',
        source: ROUTE_SOURCE,
        paint: {
          'line-color': '#3b82f6',
          'line-width': 20,
          'line-opacity': 0,
        },
      });

      // If initial polyline provided, render it
      if (initialPolyline) {
        updatePolylineOnMap(map, initialPolyline);
      }

      // Place initial stops
      if (initialStops) {
        initialStops.forEach((s) => addStopMarker(map, s));
      }
    });

    map.on('click', (e) => {
      handleMapClick(e.lngLat.lng, e.lngLat.lat);
    });

    map.on('click', CLICKABLE_LAYER, (e) => {
      if (modeRef.current !== 'stop' || !polylineRef.current) return;
      e.originalEvent.stopPropagation();
      const pt = pointOnLine(
        polylineRef.current,
        e.lngLat.lng,
        e.lngLat.lat,
      );
      if (pt) {
        setPendingStop(pt);
        setPendingName('');
        setPendingRadius(200);
      }
    });

    // Change cursor on polyline hover when in stop mode
    map.on('mouseenter', CLICKABLE_LAYER, () => {
      if (modeRef.current === 'stop') map.getCanvas().style.cursor = 'crosshair';
    });
    map.on('mouseleave', CLICKABLE_LAYER, () => {
      map.getCanvas().style.cursor = '';
    });

    const observer = new ResizeObserver(() => map.resize());
    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      markersRef.current.clear();
      waypointMarkersRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- Map helpers ---------- */

  function updatePolylineOnMap(map: mapboxgl.Map, geo: GeoJSON.LineString) {
    const source = map.getSource(ROUTE_SOURCE) as mapboxgl.GeoJSONSource | undefined;
    if (source) {
      source.setData({
        type: 'Feature',
        properties: {},
        geometry: geo,
      });
    }
  }

  function addStopMarker(map: mapboxgl.Map, stop: RouteStop) {
    const el = document.createElement('div');
    el.className =
      'flex items-center justify-center w-6 h-6 rounded-full bg-white border-2 border-blue-600 shadow-md text-xs font-bold text-blue-600 cursor-grab';
    el.textContent = String(stop.order);
    el.setAttribute('aria-label', stop.name);

    const marker = new mapboxgl.Marker({ element: el, draggable: true })
      .setLngLat([stop.lng, stop.lat])
      .setPopup(
        new mapboxgl.Popup({ offset: 12 }).setHTML(
          `<strong>${stop.name}</strong><br/><span class="text-xs">Radio: ${stop.geofenceRadiusM}m</span>`,
        ),
      )
      .addTo(map);

    marker.on('dragend', () => {
      const lngLat = marker.getLngLat();
      setStops((prev) =>
        prev.map((s) =>
          s.id === stop.id ? { ...s, lng: lngLat.lng, lat: lngLat.lat } : s,
        ),
      );
    });

    markersRef.current.set(stop.id, marker);
  }

  function addWaypointMarker(map: mapboxgl.Map, wp: Waypoint, index: number) {
    const el = document.createElement('div');
    el.className =
      'w-3 h-3 rounded-full bg-blue-500 border-2 border-white shadow';
    el.setAttribute('aria-label', `Waypoint ${index + 1}`);

    const marker = new mapboxgl.Marker({ element: el })
      .setLngLat([wp.lng, wp.lat])
      .addTo(map);

    waypointMarkersRef.current.push(marker);
  }

  /* ---------- Fetch and render route ---------- */

  const recalculateRoute = useCallback(
    async (wps: Waypoint[]) => {
      const map = mapRef.current;
      if (!map) return;

      if (wps.length < 2) {
        setPolyline(null);
        updatePolylineOnMap(map, { type: 'LineString', coordinates: [] });
        return;
      }

      setIsFetching(true);
      try {
        const geo = await fetchDirections(wps);
        if (geo) {
          setPolyline(geo);
          updatePolylineOnMap(map, geo);
        }
      } finally {
        setIsFetching(false);
      }
    },
    [],
  );

  /* ---------- Click handler ---------- */

  const handleMapClick = useCallback(
    (lng: number, lat: number) => {
      if (modeRef.current !== 'draw') return;

      const map = mapRef.current;
      if (!map) return;

      const next = [...waypointsRef.current, { lng, lat }];
      setWaypoints(next);
      waypointsRef.current = next;
      addWaypointMarker(map, { lng, lat }, next.length - 1);
      recalculateRoute(next);
    },
    [recalculateRoute],
  );

  /* ---------- Undo last waypoint ---------- */

  const handleUndo = useCallback(() => {
    if (waypoints.length === 0) return;
    const next = waypoints.slice(0, -1);
    setWaypoints(next);

    // Remove last waypoint marker
    const last = waypointMarkersRef.current.pop();
    last?.remove();

    recalculateRoute(next);
  }, [waypoints, recalculateRoute]);

  /* ---------- Clear everything ---------- */

  const handleClear = useCallback(() => {
    setWaypoints([]);
    setPolyline(null);
    setStops([]);
    setPendingStop(null);

    const map = mapRef.current;
    if (map) {
      updatePolylineOnMap(map, { type: 'LineString', coordinates: [] });
    }

    // Remove all markers
    waypointMarkersRef.current.forEach((m) => m.remove());
    waypointMarkersRef.current = [];
    markersRef.current.forEach((m) => m.remove());
    markersRef.current.clear();
  }, []);

  /* ---------- Confirm pending stop ---------- */

  const handleConfirmStop = useCallback(() => {
    if (!pendingStop || !pendingName.trim()) return;
    const map = mapRef.current;
    if (!map) return;

    const newStop: RouteStop = {
      id: generateStopId(),
      name: pendingName.trim(),
      lng: pendingStop.lng,
      lat: pendingStop.lat,
      order: stopsRef.current.length + 1,
      geofenceRadiusM: pendingRadius,
    };

    const next = [...stopsRef.current, newStop];
    setStops(next);
    addStopMarker(map, newStop);
    setPendingStop(null);
    setPendingName('');
    setPendingRadius(200);
  }, [pendingStop, pendingName, pendingRadius]);

  /* ---------- Remove stop ---------- */

  const handleRemoveStop = useCallback((id: string) => {
    setStops((prev) => {
      const filtered = prev.filter((s) => s.id !== id);
      return filtered.map((s, i) => ({ ...s, order: i + 1 }));
    });

    const marker = markersRef.current.get(id);
    if (marker) {
      marker.remove();
      markersRef.current.delete(id);
    }
  }, []);

  /* ---------- Render ---------- */

  return (
    <div className="flex gap-4">
      {/* Sidebar panel */}
      <div className="flex w-72 flex-col gap-3 shrink-0">
        {/* Mode toggle */}
        <div className="flex gap-2">
          <Button
            variant={mode === 'draw' ? 'default' : 'outline'}
            size="sm"
            className="flex-1"
            onClick={() => setMode('draw')}
          >
            <MousePointerClick className="mr-1 h-4 w-4" />
            Trazar ruta
          </Button>
          <Button
            variant={mode === 'stop' ? 'default' : 'outline'}
            size="sm"
            className="flex-1"
            disabled={!polyline}
            onClick={() => setMode('stop')}
          >
            <MapPin className="mr-1 h-4 w-4" />
            Paradas
          </Button>
        </div>

        {/* Draw mode controls */}
        {mode === 'draw' && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              Haz clic en el mapa para agregar puntos de ruta. La polylinea se
              calcula automaticamente siguiendo la carretera.
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handleUndo}
                disabled={waypoints.length === 0 || isFetching}
              >
                <Undo2 className="mr-1 h-4 w-4" />
                Deshacer
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleClear}
                disabled={waypoints.length === 0 && stops.length === 0}
              >
                <Trash2 className="mr-1 h-4 w-4" />
                Limpiar
              </Button>
            </div>
            {isFetching && (
              <p className="text-xs text-blue-600">Calculando ruta...</p>
            )}
          </div>
        )}

        {/* Stop mode controls */}
        {mode === 'stop' && (
          <div className="space-y-2">
            <p className="text-xs text-muted-foreground">
              Haz clic sobre la linea de la ruta para agregar una parada.
            </p>

            {pendingStop && (
              <div className="space-y-2 rounded-md border p-3">
                <p className="text-xs font-medium">Nueva parada</p>
                <Input
                  placeholder="Nombre de la parada"
                  value={pendingName}
                  onChange={(e) => setPendingName(e.target.value)}
                  autoFocus
                />
                <div>
                  <label className="text-xs text-muted-foreground">
                    Radio de geofence: {pendingRadius}m
                  </label>
                  <input
                    type="range"
                    min={50}
                    max={500}
                    step={10}
                    value={pendingRadius}
                    onChange={(e) => setPendingRadius(Number(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                  <div className="flex justify-between text-[10px] text-muted-foreground">
                    <span>50m</span>
                    <span>500m</span>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={handleConfirmStop}
                    disabled={!pendingName.trim()}
                    className="flex-1"
                  >
                    Agregar
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setPendingStop(null)}
                    className="flex-1"
                  >
                    Cancelar
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Stops list */}
        {stops.length > 0 && (
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">
              Paradas ({stops.length})
            </p>
            <div className="max-h-60 space-y-1 overflow-y-auto">
              {stops.map((stop) => (
                <div
                  key={stop.id}
                  className="flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm"
                >
                  <GripVertical className="h-3 w-3 shrink-0 text-muted-foreground" />
                  <Badge variant="outline" className="shrink-0 text-[10px]">
                    {stop.order}
                  </Badge>
                  <span className="min-w-0 flex-1 truncate">{stop.name}</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0"
                    onClick={() => handleRemoveStop(stop.id)}
                    aria-label={`Eliminar parada ${stop.name}`}
                  >
                    <Trash2 className="h-3 w-3 text-destructive" />
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Summary */}
        <div className="mt-auto text-xs text-muted-foreground">
          <p>Waypoints: {waypoints.length}</p>
          <p>
            Polylinea:{' '}
            {polyline
              ? `${polyline.coordinates.length} puntos`
              : 'sin trazar'}
          </p>
        </div>
      </div>

      {/* Map container */}
      <div className="relative min-h-[500px] flex-1 overflow-hidden rounded-lg border">
        <div ref={containerRef} className="h-full w-full" />
        {/* Mode indicator overlay */}
        <div className="pointer-events-none absolute left-3 top-3">
          <Badge variant={mode === 'draw' ? 'default' : 'secondary'}>
            {mode === 'draw' ? 'Trazando ruta' : 'Agregando paradas'}
          </Badge>
        </div>
      </div>
    </div>
  );
}
