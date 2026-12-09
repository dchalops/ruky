/// A shared-route schedule the driver can take on a date
/// (booking-service `GET /api/v1/drivers/me/route-offers`).
class RouteOffer {
  const RouteOffer({
    required this.routeId,
    required this.routeName,
    required this.scheduleId,
    required this.date,
    required this.departureTime,
    required this.arrivalTime,
    required this.waitingPassengers,
    required this.minPassengers,
    required this.units,
    required this.applicationOpen,
    this.shortName,
    this.originName,
    this.destinationName,
    this.applicationDeadline,
    this.myTrip,
    this.lateTake = false,
  });

  final String routeId;
  final String routeName;
  final String? shortName;
  final String? originName;
  final String? destinationName;
  final String scheduleId;
  final String date; // yyyy-MM-dd
  final String departureTime; // HH:mm
  final String arrivalTime;
  final int waitingPassengers;
  final int minPassengers;
  final int units;
  final bool applicationOpen;

  /// UTC instant; show it in Quito time with [deadlineInQuito].
  final DateTime? applicationDeadline;
  final MyOfferTrip? myTrip;

  /// Inside the 3 h window: taking it is under the driver's responsibility
  /// (it is not cancelled for the minimum).
  final bool lateTake;

  /// Deadline as Quito wall-clock time (UTC-5), whatever the phone's zone.
  DateTime? get deadlineInQuito =>
      applicationDeadline?.subtract(const Duration(hours: 5));

  bool get taken => myTrip != null;

  factory RouteOffer.fromJson(Map<String, dynamic> json) {
    final my = json['myTrip'];
    final deadline = json['applicationDeadline'] as String?;
    return RouteOffer(
      routeId: json['routeId'] as String,
      routeName: json['routeName'] as String? ?? 'Ruta',
      shortName: json['shortName'] as String?,
      originName: json['originName'] as String?,
      destinationName: json['destinationName'] as String?,
      scheduleId: json['scheduleId'] as String,
      date: json['date'] as String,
      departureTime: json['departureTime'] as String? ?? '',
      arrivalTime: json['arrivalTime'] as String? ?? '',
      waitingPassengers: (json['waitingPassengers'] as num?)?.toInt() ?? 0,
      minPassengers: (json['minPassengers'] as num?)?.toInt() ?? 3,
      units: (json['units'] as num?)?.toInt() ?? 0,
      applicationOpen: json['applicationOpen'] as bool? ?? false,
      applicationDeadline:
          deadline != null ? DateTime.tryParse(deadline)?.toUtc() : null,
      myTrip: my is Map<String, dynamic> ? MyOfferTrip.fromJson(my) : null,
      lateTake: json['lateTake'] as bool? ?? false,
    );
  }
}

/// The driver's own trip on that schedule.
class MyOfferTrip {
  const MyOfferTrip({
    required this.tripInstanceId,
    required this.passengers,
    required this.capacity,
    required this.status,
    this.confirmed = false,
    this.decisionPending = false,
    this.decisionDeadline,
  });

  final String tripInstanceId;
  final int passengers;
  final int capacity;
  final String status;

  /// Minimum reached, late take or accepted by the driver.
  final bool confirmed;

  /// Below the minimum: the driver must say whether they run it.
  final bool decisionPending;

  /// UTC instant; answer before it or the trip is cancelled.
  final DateTime? decisionDeadline;

  DateTime? get decisionDeadlineInQuito =>
      decisionDeadline?.subtract(const Duration(hours: 5));

  factory MyOfferTrip.fromJson(Map<String, dynamic> json) => MyOfferTrip(
        tripInstanceId: json['tripInstanceId'] as String,
        passengers: (json['passengers'] as num?)?.toInt() ?? 0,
        capacity: (json['capacity'] as num?)?.toInt() ?? 4,
        status: json['status'] as String? ?? 'OPEN',
        confirmed: json['confirmed'] as bool? ?? false,
        decisionPending: json['decisionPending'] as bool? ?? false,
        decisionDeadline: json['decisionDeadline'] is String
            ? DateTime.tryParse(json['decisionDeadline'] as String)?.toUtc()
            : null,
      );
}

/// Result of taking a schedule.
class ApplyOutcome {
  const ApplyOutcome({
    required this.assignedFromWaiting,
    required this.capacity,
    required this.minPassengers,
    required this.alreadyApplied,
  });

  final int assignedFromWaiting;
  final int capacity;
  final int minPassengers;
  final bool alreadyApplied;

  factory ApplyOutcome.fromJson(Map<String, dynamic> json) => ApplyOutcome(
        assignedFromWaiting:
            (json['assignedFromWaiting'] as num?)?.toInt() ?? 0,
        capacity: (json['capacity'] as num?)?.toInt() ?? 4,
        minPassengers: (json['minPassengers'] as num?)?.toInt() ?? 3,
        alreadyApplied: json['alreadyApplied'] as bool? ?? false,
      );
}
