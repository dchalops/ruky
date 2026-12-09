/**
 * User-facing preference categories (what the passenger/driver apps show in
 * "Preferencias de notificación"). Templates are mapped to a category here;
 * preferences are stored per (user, category, channel) in
 * user_notification_preferences.
 *
 * IN_APP is never user-configurable: it is the in-app inbox and is always kept.
 */
export const PREFERENCE_CATEGORIES = [
  'TRANSACTIONAL',
  'SECURITY',
  'REMINDER',
  'MARKETING',
] as const;

export type PreferenceCategory = (typeof PREFERENCE_CATEGORIES)[number];

export const CONFIGURABLE_CHANNELS = ['PUSH', 'SMS', 'EMAIL'] as const;
export type ConfigurableChannel = (typeof CONFIGURABLE_CHANNELS)[number];

interface CategoryConfig {
  channels: ConfigurableChannel[];
  /** Locked categories cannot be disabled by the user (safety alerts). */
  locked: boolean;
  /** Value used when the user never set a preference. */
  defaultEnabled: boolean;
}

export const CATEGORY_CONFIG: Record<PreferenceCategory, CategoryConfig> = {
  TRANSACTIONAL: { channels: ['PUSH', 'EMAIL', 'SMS'], locked: false, defaultEnabled: true },
  SECURITY: { channels: ['PUSH', 'SMS'], locked: true, defaultEnabled: true },
  REMINDER: { channels: ['PUSH', 'EMAIL'], locked: false, defaultEnabled: true },
  // Marketing is opt-in.
  MARKETING: { channels: ['PUSH', 'EMAIL', 'SMS'], locked: false, defaultEnabled: false },
};

export function categoryForTemplate(templateKey: string): PreferenceCategory {
  if (
    templateKey === 'booking.sos_triggered' ||
    templateKey.startsWith('location.') ||
    templateKey.startsWith('security.')
  ) {
    return 'SECURITY';
  }
  if (templateKey.startsWith('rating.') || templateKey.includes('reminder')) {
    return 'REMINDER';
  }
  if (templateKey.startsWith('promo.') || templateKey.startsWith('marketing.')) {
    return 'MARKETING';
  }
  return 'TRANSACTIONAL';
}

/**
 * Deep link (passenger app GoRouter path) attached to IN_APP / push data.
 * Consumers usually set data.route themselves; this is the fallback.
 */
export function routeFor(
  templateKey: string | null,
  data: Record<string, unknown> | null | undefined,
): string | null {
  const d = data ?? {};
  if (typeof d.route === 'string' && d.route.length > 0) return d.route;
  const bookingId = typeof d.booking_id === 'string' ? d.booking_id : '';
  const requestId = typeof d.request_id === 'string' ? d.request_id : '';
  switch (templateKey) {
    case 'match.assigned':
    case 'trip.driver_arrived':
    case 'trip.started':
      return bookingId ? `/tracking/${bookingId}` : null;
    case 'trip.completed':
    case 'booking.cancelled':
    case 'booking.no_show':
      return bookingId ? `/trips/${bookingId}` : null;
    case 'payment.failed':
      return '/payment-methods';
    case 'dispatch.driver_assigned':
    case 'dispatch.driver_arrived':
      return requestId ? `/private-ride/tracking/${requestId}` : null;
    default:
      return null;
  }
}
