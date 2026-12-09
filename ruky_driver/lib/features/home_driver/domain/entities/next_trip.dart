class NextTrip {
  const NextTrip({
    required this.tripInstanceId,
    required this.routeName,
    required this.departureTime,
    required this.boardingStopName,
    required this.passengerCount,
    this.totalSeats = 4,
    this.status = 'SCHEDULED',
    this.departureDate,
    this.vehiclePlate,
  });

  final String tripInstanceId;
  final String routeName;
  final String departureTime; // HH:mm
  final String? departureDate; // yyyy-MM-dd
  final String boardingStopName; // first stop of the route ('' if unknown)
  final int passengerCount;
  final int totalSeats;
  final String status;
  final String? vehiclePlate;

  factory NextTrip.fromJson(Map<String, dynamic> json) {
    return NextTrip(
      tripInstanceId: json['tripInstanceId'] as String,
      routeName: json['routeName'] as String? ?? 'Ruta',
      departureTime: json['departureTime'] as String? ?? '',
      departureDate: json['departureDate'] as String?,
      boardingStopName: json['boardingStopName'] as String? ?? '',
      passengerCount: json['passengerCount'] as int? ?? 0,
      totalSeats: json['totalSeats'] as int? ?? 4,
      status: json['status'] as String? ?? 'SCHEDULED',
      vehiclePlate: json['vehiclePlate'] as String?,
    );
  }
}

class ScheduleTrip {
  const ScheduleTrip({
    required this.tripInstanceId,
    required this.routeId,
    required this.routeName,
    required this.departureTime,
    required this.status,
    required this.passengerCount,
    required this.totalSeats,
    this.departureDate,
    this.vehiclePlate,
  });

  final String tripInstanceId;
  final String routeId;
  final String routeName;
  final String departureTime; // HH:mm
  final String? departureDate; // yyyy-MM-dd
  /// SCHEDULED, OPEN, LOCKED, IN_PROGRESS, COMPLETED, CANCELLED
  final String status;
  final int passengerCount;
  final int totalSeats;
  final String? vehiclePlate;

  /// Trips the driver can still open (start / operate).
  bool get isOperable =>
      status == 'SCHEDULED' ||
      status == 'OPEN' ||
      status == 'LOCKED' ||
      status == 'IN_PROGRESS';

  factory ScheduleTrip.fromJson(Map<String, dynamic> json) {
    return ScheduleTrip(
      tripInstanceId: json['tripInstanceId'] as String,
      routeId: json['routeId'] as String,
      routeName: json['routeName'] as String? ?? 'Ruta',
      departureTime: json['departureTime'] as String? ?? '',
      departureDate: json['departureDate'] as String?,
      status: json['status'] as String? ?? 'SCHEDULED',
      passengerCount: json['passengerCount'] as int? ?? 0,
      totalSeats: json['totalSeats'] as int? ?? 4,
      vehiclePlate: json['vehiclePlate'] as String?,
    );
  }
}
