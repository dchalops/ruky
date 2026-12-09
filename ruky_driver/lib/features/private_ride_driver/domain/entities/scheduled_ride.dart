/// A private ride as dispatch-service lists it for drivers
/// (`RequestDetailResponse`, snake_case): scheduled rides to take, the ones
/// taken, or the ride under way.
class ScheduledRide {
  const ScheduledRide({
    required this.requestId,
    required this.status,
    this.scheduledAt,
    this.originAddress = '',
    this.destAddress = '',
    this.fare,
    this.currency = 'USD',
    this.distanceKm,
    this.durationSeconds,
  });

  final String requestId;
  final String status;

  /// UTC pickup time (null for on-demand rides).
  final DateTime? scheduledAt;
  final String originAddress;
  final String destAddress;
  final double? fare;
  final String currency;
  final double? distanceKm;
  final int? durationSeconds;

  /// Pickup time in Quito (UTC-5), whatever the phone's time zone.
  DateTime? get scheduledAtQuito =>
      scheduledAt?.toUtc().subtract(const Duration(hours: 5));

  static const _days = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  static const _months = [
    'ene',
    'feb',
    'mar',
    'abr',
    'may',
    'jun',
    'jul',
    'ago',
    'sep',
    'oct',
    'nov',
    'dic',
  ];

  /// "Vie 20 nov · 11:45" (Quito).
  String get whenLabel {
    final q = scheduledAtQuito;
    if (q == null) return 'Ahora';
    final hh = q.hour.toString().padLeft(2, '0');
    final mm = q.minute.toString().padLeft(2, '0');
    return '${_days[q.weekday - 1]} ${q.day} ${_months[q.month - 1]} · $hh:$mm';
  }

  factory ScheduledRide.fromJson(Map<String, dynamic> json) {
    double? toDouble(Object? v) =>
        v is num ? v.toDouble() : double.tryParse(v?.toString() ?? '');
    final at = json['scheduled_at'];
    return ScheduledRide(
      requestId: (json['request_id'] ?? json['id']) as String,
      status: json['status'] as String? ?? 'SCHEDULED',
      scheduledAt: at is String ? DateTime.tryParse(at)?.toUtc() : null,
      originAddress: json['origin_address'] as String? ?? '',
      destAddress: json['dest_address'] as String? ?? '',
      fare: toDouble(json['final_fare']) ?? toDouble(json['fare']),
      currency: json['currency'] as String? ?? 'USD',
      distanceKm: toDouble(json['distance_km']),
      durationSeconds: (json['trip_duration_seconds'] as num?)?.toInt(),
    );
  }
}
