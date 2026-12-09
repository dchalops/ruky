import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock mapbox-gl since jsdom doesn't have WebGL
vi.mock('mapbox-gl', () => ({
  default: {
    accessToken: 'test-token',
    Map: vi.fn().mockImplementation(() => ({
      on: vi.fn(),
      remove: vi.fn(),
      addControl: vi.fn(),
      resize: vi.fn(),
      isStyleLoaded: vi.fn().mockReturnValue(true),
      addSource: vi.fn(),
      addLayer: vi.fn(),
      getSource: vi.fn(),
    })),
    NavigationControl: vi.fn(),
    Marker: vi.fn().mockImplementation(() => ({
      setLngLat: vi.fn().mockReturnThis(),
      addTo: vi.fn().mockReturnThis(),
      setPopup: vi.fn().mockReturnThis(),
      remove: vi.fn(),
    })),
    Popup: vi.fn().mockImplementation(() => ({
      setHTML: vi.fn().mockReturnThis(),
    })),
  },
}));

// Since RouteEditor depends on mapbox-gl heavily, we test the logic aspects
// by importing and testing the stop management UI
import { RouteEditor } from '@/components/map/route-editor';

describe('RouteEditor', () => {
  const onChange = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    // Mock fetch for Mapbox Directions API
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          routes: [
            {
              geometry: {
                type: 'LineString',
                coordinates: [
                  [-78.5, -0.1],
                  [-78.5, -0.2],
                ],
              },
            },
          ],
        }),
    });
  });

  it('renders with mode toggle buttons', () => {
    render(<RouteEditor onChange={onChange} />);

    expect(screen.getByLabelText('Dibujar ruta')).toBeInTheDocument();
    expect(screen.getByLabelText('Añadir parada')).toBeInTheDocument();
  });

  it('renders stop list panel', () => {
    render(
      <RouteEditor
        initialStops={[
          { id: 's1', name: 'Terminal Norte', lat: -0.1, lng: -78.5, order: 0, geofenceRadiusM: 100 },
          { id: 's2', name: 'Terminal Sur', lat: -0.3, lng: -78.5, order: 1, geofenceRadiusM: 100 },
        ]}
        onChange={onChange}
      />,
    );

    expect(screen.getByText('Terminal Norte')).toBeInTheDocument();
    expect(screen.getByText('Terminal Sur')).toBeInTheDocument();
  });

  it('shows validation error if less than 2 stops', async () => {
    render(
      <RouteEditor
        initialStops={[
          { id: 's1', name: 'Solo una', lat: -0.1, lng: -78.5, order: 0, geofenceRadiusM: 100 },
        ]}
        onChange={onChange}
      />,
    );

    // Should show validation warning
    expect(screen.getByText(/mínimo 2 paradas/i)).toBeInTheDocument();
  });

  it('shows stop count', () => {
    render(
      <RouteEditor
        initialStops={[
          { id: 's1', name: 'A', lat: -0.1, lng: -78.5, order: 0, geofenceRadiusM: 100 },
          { id: 's2', name: 'B', lat: -0.2, lng: -78.5, order: 1, geofenceRadiusM: 100 },
          { id: 's3', name: 'C', lat: -0.3, lng: -78.5, order: 2, geofenceRadiusM: 100 },
        ]}
        onChange={onChange}
      />,
    );

    expect(screen.getByText('3 paradas')).toBeInTheDocument();
  });
});
