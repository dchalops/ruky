import { useEffect, useRef, useCallback } from 'react';
import { mapboxgl, OSM_STYLE, QUITO_CENTER, DEFAULT_ZOOM } from '@/lib/mapbox';

interface MarkerDef {
  id: string;
  lng: number;
  lat: number;
  color?: string;
  popup?: string;
}

interface PolylineDef {
  id: string;
  geojson: GeoJSON.LineString;
  color?: string;
  width?: number;
}

interface MapboxMapProps {
  markers?: MarkerDef[];
  polylines?: PolylineDef[];
  center?: [number, number];
  zoom?: number;
  onClick?: (lng: number, lat: number) => void;
  onLoad?: (map: mapboxgl.Map) => void;
  className?: string;
  interactive?: boolean;
}

export function MapboxMap({
  markers = [],
  polylines = [],
  center = QUITO_CENTER,
  zoom = DEFAULT_ZOOM,
  onClick,
  onLoad,
  className = 'h-full w-full',
  interactive = true,
}: MapboxMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<Map<string, mapboxgl.Marker>>(new Map());

  useEffect(() => {
    if (!containerRef.current) return;

    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: OSM_STYLE,
      center,
      zoom,
      interactive,
    });

    map.addControl(new mapboxgl.NavigationControl(), 'top-right');

    map.on('load', () => {
      mapRef.current = map;
      onLoad?.(map);
    });

    if (onClick) {
      map.on('click', (e) => onClick(e.lngLat.lng, e.lngLat.lat));
    }

    // ResizeObserver
    const observer = new ResizeObserver(() => map.resize());
    observer.observe(containerRef.current);

    return () => {
      observer.disconnect();
      map.remove();
      mapRef.current = null;
      markersRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const currentIds = new Set(markers.map((m) => m.id));

    // Remove old markers
    markersRef.current.forEach((marker, id) => {
      if (!currentIds.has(id)) {
        marker.remove();
        markersRef.current.delete(id);
      }
    });

    // Add/update markers
    markers.forEach((m) => {
      const existing = markersRef.current.get(m.id);
      if (existing) {
        existing.setLngLat([m.lng, m.lat]);
      } else {
        const el = document.createElement('div');
        el.className = 'w-3 h-3 rounded-full border-2 border-white shadow-md';
        el.style.backgroundColor = m.color ?? '#22c55e';
        el.setAttribute('aria-label', m.popup ?? m.id);

        const marker = new mapboxgl.Marker({ element: el }).setLngLat([m.lng, m.lat]);

        if (m.popup) {
          marker.setPopup(new mapboxgl.Popup({ offset: 10 }).setHTML(m.popup));
        }

        marker.addTo(map);
        markersRef.current.set(m.id, marker);
      }
    });
  }, [markers]);

  // Update polylines
  const updatePolylines = useCallback(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    polylines.forEach((pl) => {
      const sourceId = `polyline-${pl.id}`;
      const layerId = `polyline-layer-${pl.id}`;
      const source = map.getSource(sourceId) as mapboxgl.GeoJSONSource | undefined;

      if (source) {
        source.setData({ type: 'Feature', properties: {}, geometry: pl.geojson });
      } else {
        map.addSource(sourceId, {
          type: 'geojson',
          data: { type: 'Feature', properties: {}, geometry: pl.geojson },
        });
        map.addLayer({
          id: layerId,
          type: 'line',
          source: sourceId,
          paint: {
            'line-color': pl.color ?? '#3b82f6',
            'line-width': pl.width ?? 4,
          },
        });
      }
    });
  }, [polylines]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (map.isStyleLoaded()) {
      updatePolylines();
    } else {
      map.on('load', updatePolylines);
    }
  }, [updatePolylines]);

  return <div ref={containerRef} className={className} />;
}
