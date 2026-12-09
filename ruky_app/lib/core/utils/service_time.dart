/// Wall-clock time of the service area (Quito, America/Guayaquil: UTC-5, no
/// DST). Schedules and booking dates are in this zone on the backend, so the
/// "today" and "already departed" logic must not depend on the phone's zone.
DateTime serviceNow() =>
    DateTime.now().toUtc().subtract(const Duration(hours: 5));
