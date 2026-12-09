/**
 * Maps without tokens: MapLibre GL (open-source fork of Mapbox GL, same API)
 * with standard OpenStreetMap raster tiles, like the mobile apps. Exported
 * as `mapboxgl` so the map components keep their code. For heavy production
 * traffic use your own / a paid tile provider (OSM tile usage policy).
 */
import * as maplibregl from 'maplibre-gl';
import type { StyleSpecification } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

export const OSM_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© colaboradores de OpenStreetMap',
    },
  },
  layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
};

export const QUITO_CENTER: [number, number] = [-78.4678, -0.1807];
export const DEFAULT_ZOOM = 12;

/** Driving route between points (OSRM public server, no token). */
export function directionsUrl(coords: string): string {
  return `https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`;
}

export { maplibregl as mapboxgl };
