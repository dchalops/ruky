/**
 * Public stop shape. `sequence` is canonical; `order` (admin web) and
 * `stopOrder` (pricing-service) are aliases kept for existing consumers.
 */
export function toStopResponse(stop: Record<string, unknown>) {
  return {
    id: stop['id'],
    routeId: stop['routeId'],
    name: stop['name'],
    sequence: stop['sequence'],
    order: stop['sequence'],
    stopOrder: stop['sequence'],
    lat: stop['lat'],
    lng: stop['lng'],
    address: stop['address'] ?? null,
  };
}
