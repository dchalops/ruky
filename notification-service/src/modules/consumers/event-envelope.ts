/**
 * Event envelope helpers.
 *
 * Every Go producer (booking, matching, dispatch, location) publishes from its
 * outbox worker an envelope:
 *
 *   { event_id, event_type, aggregate_type, aggregate_id,
 *     payload: { ... }, timestamp, metadata: { source_service } }
 *
 * payment-service publishes the same envelope (it used to publish the bare
 * payload, so bare payloads are still accepted for backward compatibility).
 *
 * Payload key casing is NOT uniform across producers: booking/matching/location
 * use camelCase (bookingId, userId, tripInstanceId), dispatch and the SOS event
 * use snake_case (request_id, passenger_id). Handlers therefore read keys via
 * `pick()` with the exact key names of each producer.
 */

export interface EventEnvelope {
  eventId?: string;
  eventType?: string;
  aggregateType?: string;
  aggregateId?: string;
  timestamp?: string;
  sourceService?: string;
  payload: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Unwraps a producer envelope; a bare payload is returned as `{ payload: raw }`. */
export function parseEnvelope(raw: unknown): EventEnvelope {
  if (!isRecord(raw)) {
    return { payload: {} };
  }

  const looksLikeEnvelope =
    isRecord(raw.payload) &&
    ('event_type' in raw || 'event_id' in raw || 'aggregate_id' in raw);

  if (!looksLikeEnvelope) {
    return { payload: raw };
  }

  const metadata = isRecord(raw.metadata) ? raw.metadata : {};
  return {
    eventId: asString(raw.event_id),
    eventType: asString(raw.event_type),
    aggregateType: asString(raw.aggregate_type),
    aggregateId: asString(raw.aggregate_id),
    timestamp: asString(raw.timestamp),
    sourceService: asString(metadata.source_service),
    payload: raw.payload as Record<string, unknown>,
  };
}

/** Converts scalar JSON values to a trimmed string; empty/null/objects → undefined. */
export function asString(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return undefined;
}

/** Returns the first non-empty value among `keys` as a string. */
export function pick(
  payload: Record<string, unknown>,
  ...keys: string[]
): string | undefined {
  for (const key of keys) {
    const value = asString(payload[key]);
    if (value !== undefined) return value;
  }
  return undefined;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/** True for a syntactically valid, non-nil UUID (notification.user_id is UUID). */
export function isUuid(value: string | undefined): value is string {
  return !!value && UUID_RE.test(value) && value !== NIL_UUID;
}

/** Formats a decimal string as money with 2 decimals ("12.5" → "12.50"). */
export function money(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : value;
}
