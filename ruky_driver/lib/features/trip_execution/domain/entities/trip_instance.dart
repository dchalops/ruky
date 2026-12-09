/// Driver view of a shared trip, as returned by booking-service
/// `GET /api/v1/trips/:tripInstanceId`.
class TripInstance {
  const TripInstance({
    required this.id,
    required this.routeId,
    required this.routeName,
    required this.departureTime,
    required this.status,
    required this.stops,
    required this.passengers,
    this.departureDate,
    this.vehiclePlate,
    this.currentStopIndex,
    this.noShowWaitMinutes = 3,
    this.stopsAvailable = true,
  });

  final String id;
  final String routeId;
  final String routeName;
  final String departureTime; // HH:mm
  final String? departureDate; // yyyy-MM-dd
  /// SCHEDULED, OPEN, LOCKED, IN_PROGRESS, COMPLETED, CANCELLED
  final String status;
  final List<TripStop> stops;
  final List<TripPassenger> passengers;
  final String? vehiclePlate;

  /// Index into [stops] of the stop the driver is heading to / standing at.
  final int? currentStopIndex;
  final int noShowWaitMinutes;

  /// False when booking-service could not read the stops from catalog-service
  /// (names/coordinates are then placeholders).
  final bool stopsAvailable;

  bool get isInProgress => status == 'IN_PROGRESS';
  bool get isScheduled => status == 'SCHEDULED';
  bool get isFinished => status == 'COMPLETED' || status == 'CANCELLED';
  bool get canStart =>
      status == 'SCHEDULED' || status == 'OPEN' || status == 'LOCKED';

  TripStop? get currentStop {
    final i = currentStopIndex;
    if (i == null || i < 0 || i >= stops.length) return null;
    return stops[i];
  }

  factory TripInstance.fromJson(Map<String, dynamic> json) {
    return TripInstance(
      id: json['id'] as String,
      routeId: json['routeId'] as String,
      routeName: json['routeName'] as String? ?? 'Ruta',
      departureTime: json['departureTime'] as String? ?? '',
      departureDate: json['departureDate'] as String?,
      status: json['status'] as String? ?? 'SCHEDULED',
      vehiclePlate: json['vehiclePlate'] as String?,
      currentStopIndex: json['currentStopIndex'] as int?,
      noShowWaitMinutes: json['noShowWaitMinutes'] as int? ?? 3,
      stopsAvailable: json['stopsAvailable'] as bool? ?? true,
      stops: (json['stops'] as List<dynamic>?)
              ?.map((s) => TripStop.fromJson(s as Map<String, dynamic>))
              .toList() ??
          [],
      passengers: (json['passengers'] as List<dynamic>?)
              ?.map((p) => TripPassenger.fromJson(p as Map<String, dynamic>))
              .toList() ??
          [],
    );
  }
}

class TripStop {
  const TripStop({
    required this.id,
    required this.name,
    required this.lat,
    required this.lng,
    required this.order,
    this.status = 'PENDING',
    this.arrivedAt,
    this.departedAt,
    this.boardingCount,
    this.alightingCount,
  });

  final String id;
  final String name;
  final double lat;
  final double lng;
  final int order; // catalog sequence
  /// PENDING, ARRIVED, DEPARTED
  final String status;
  final DateTime? arrivedAt;
  final DateTime? departedAt;
  final int? boardingCount;
  final int? alightingCount;

  bool get isPending => status == 'PENDING';
  bool get isArrived => status == 'ARRIVED';
  bool get isDeparted => status == 'DEPARTED';

  factory TripStop.fromJson(Map<String, dynamic> json) {
    return TripStop(
      id: json['id'] as String,
      name: json['name'] as String? ?? 'Parada',
      lat: (json['lat'] as num?)?.toDouble() ?? 0,
      lng: (json['lng'] as num?)?.toDouble() ?? 0,
      order: json['order'] as int? ?? 0,
      status: json['status'] as String? ?? 'PENDING',
      arrivedAt: _parseDate(json['arrivedAt']),
      departedAt: _parseDate(json['departedAt']),
      boardingCount: json['boardingCount'] as int?,
      alightingCount: json['alightingCount'] as int?,
    );
  }
}

class TripPassenger {
  const TripPassenger({
    required this.bookingId,
    required this.passengerName,
    required this.boardingStopId,
    required this.boardingStopName,
    required this.alightingStopId,
    required this.alightingStopName,
    required this.passengers,
    required this.status,
    this.bookingStatus = '',
    this.arrivedAt,
    this.notes,
    this.avatarUrl,
    this.seatNumbers = const [],
  });

  final String bookingId;

  /// First name + last initial ("Ana P."), from user-service.
  final String passengerName;

  final String? avatarUrl;

  /// Seats of this booking (1 = front passenger seat); empty if unassigned.
  final List<int> seatNumbers;

  /// "Asiento 2" / "Asientos 2, 3" or "1 puesto" when there are no numbers.
  String get seatsLabel {
    if (seatNumbers.isEmpty) {
      return passengers == 1 ? '1 puesto' : '$passengers puestos';
    }
    final list = seatNumbers.join(', ');
    return seatNumbers.length == 1 ? 'Asiento $list' : 'Asientos $list';
  }

  /// Initials for the avatar placeholder ("Ana P." → "AP").
  String get initials {
    final parts = passengerName
        .replaceAll('.', '')
        .split(' ')
        .where((p) => p.isNotEmpty)
        .toList();
    if (parts.isEmpty) return '?';
    return parts.take(2).map((p) => p[0].toUpperCase()).join();
  }

  final String boardingStopId;
  final String boardingStopName;
  final String alightingStopId;
  final String alightingStopName;
  final int passengers; // seats

  /// Driver-facing status: PENDING_PAYMENT, CONFIRMED, BOARDED, ALIGHTED, NO_SHOW
  final String status;

  /// Raw booking status (e.g. DRIVER_ARRIVED).
  final String bookingStatus;

  /// When the driver arrived at the boarding stop (starts the no-show timer).
  final DateTime? arrivedAt;
  final String? notes;

  bool get isConfirmed => status == 'CONFIRMED';
  bool get isBoarded => status == 'BOARDED';
  bool get isNoShow => status == 'NO_SHOW';
  bool get isAlighted => status == 'ALIGHTED';
  bool get isPendingPayment => status == 'PENDING_PAYMENT';

  /// Board / no-show are only possible once the driver registered the arrival
  /// at the passenger's boarding stop.
  bool get isWaitingAtStop => bookingStatus == 'DRIVER_ARRIVED';

  /// Earliest moment the driver may mark a no-show.
  DateTime? noShowAvailableAt(int waitMinutes) =>
      arrivedAt?.add(Duration(minutes: waitMinutes));

  factory TripPassenger.fromJson(Map<String, dynamic> json) {
    return TripPassenger(
      bookingId: json['bookingId'] as String,
      passengerName: json['passengerName'] as String? ?? 'Pasajero',
      boardingStopId: json['boardingStopId'] as String,
      boardingStopName: json['boardingStopName'] as String? ?? '',
      alightingStopId: json['alightingStopId'] as String,
      alightingStopName: json['alightingStopName'] as String? ?? '',
      passengers: json['passengers'] as int? ?? 1,
      status: json['status'] as String? ?? 'CONFIRMED',
      bookingStatus: json['bookingStatus'] as String? ?? '',
      arrivedAt: _parseDate(json['arrivedAt']),
      notes: json['passengerNotes'] as String?,
      avatarUrl: json['passengerAvatarUrl'] as String?,
      seatNumbers: (json['seatNumbers'] as List<dynamic>? ?? const [])
          .whereType<num>()
          .map((n) => n.toInt())
          .toList(),
    );
  }
}

DateTime? _parseDate(Object? raw) =>
    raw is String ? DateTime.tryParse(raw)?.toLocal() : null;
