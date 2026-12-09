import '../../../../core/utils/plate_mask.dart';

/// A passenger booking, parsed from booking-service `BookingView`
/// (`GET /api/v1/bookings/:id` and items of `GET /api/v1/bookings/me`).
///
/// Route and stop names are not part of the booking-service payload; the
/// repositories enrich them from catalog-service when available.
class Booking {
  const Booking({
    required this.id,
    required this.routeId,
    required this.tripInstanceId,
    required this.boardingStopId,
    required this.alightingStopId,
    required this.passengers,
    required this.totalAmount,
    required this.status,
    this.rawStatus = '',
    this.currency = 'USD',
    this.scheduleId,
    this.departureDate,
    this.boardingStopName,
    this.alightingStopName,
    this.routeName,
    this.departureTime,
    this.driverId,
    this.driverName,
    this.vehiclePlate,
    this.paymentId,
    this.tripStatus,
    this.createdAt,
  });

  final String id;
  final String routeId;
  final String tripInstanceId;
  final String boardingStopId; // pickupStopId
  final String alightingStopId; // dropoffStopId
  final int passengers; // seats
  final double totalAmount; // finalFare ?? lockedFare
  final String currency;

  /// Simplified status for the UI: CONFIRMED, IN_PROGRESS, COMPLETED, CANCELLED
  /// (see [bookingDisplayStatus]).
  final String status;

  /// booking-service status (PENDING_PAYMENT, PAID, ..., NO_SHOW, REFUNDED).
  final String rawStatus;
  final String? scheduleId;
  final String? departureDate; // yyyy-MM-dd
  final String? departureTime; // HH:mm
  final String? boardingStopName;
  final String? alightingStopName;
  final String? routeName;
  final String? driverId;
  final String? driverName;
  final String? vehiclePlate;
  final String? paymentId;
  final String? tripStatus;
  final DateTime? createdAt;

  bool get canCancel => cancellableStatuses.contains(rawStatus);

  factory Booking.fromJson(Map<String, dynamic> json) {
    final raw = json['status'] as String? ?? '';
    return Booking(
      id: json['id'] as String,
      routeId: json['routeId'] as String? ?? '',
      tripInstanceId: json['tripInstanceId'] as String? ?? '',
      scheduleId: json['scheduleId'] as String?,
      boardingStopId:
          (json['pickupStopId'] ?? json['boardingStopId']) as String,
      alightingStopId:
          (json['dropoffStopId'] ?? json['alightingStopId']) as String,
      passengers: (json['seats'] ?? json['passengers']) as int? ?? 1,
      totalAmount: parseAmount(json['finalFare']) ??
          parseAmount(json['lockedFare']) ??
          parseAmount(json['totalAmount']) ??
          0,
      currency: json['currency'] as String? ?? 'USD',
      status: bookingDisplayStatus(raw),
      rawStatus: raw,
      departureDate: json['departureDate'] as String?,
      departureTime: json['departureTime'] as String?,
      boardingStopName: json['boardingStopName'] as String?,
      alightingStopName: json['alightingStopName'] as String?,
      routeName: json['routeName'] as String?,
      driverId: json['driverId'] as String?,
      driverName: json['driverName'] as String?,
      vehiclePlate: maskPlate(json['vehiclePlate'] as String?),
      paymentId: json['paymentId'] as String?,
      tripStatus: json['tripStatus'] as String?,
      createdAt: json['createdAt'] != null
          ? DateTime.tryParse(json['createdAt'] as String)?.toLocal()
          : null,
    );
  }

  Booking copyWith({
    String? routeName,
    String? boardingStopName,
    String? alightingStopName,
  }) {
    return Booking(
      id: id,
      routeId: routeId,
      tripInstanceId: tripInstanceId,
      boardingStopId: boardingStopId,
      alightingStopId: alightingStopId,
      passengers: passengers,
      totalAmount: totalAmount,
      status: status,
      rawStatus: rawStatus,
      currency: currency,
      scheduleId: scheduleId,
      departureDate: departureDate,
      departureTime: departureTime,
      boardingStopName: boardingStopName ?? this.boardingStopName,
      alightingStopName: alightingStopName ?? this.alightingStopName,
      routeName: routeName ?? this.routeName,
      driverId: driverId,
      driverName: driverName,
      vehiclePlate: vehiclePlate,
      paymentId: paymentId,
      tripStatus: tripStatus,
      createdAt: createdAt,
    );
  }
}

/// A page of `GET /api/v1/bookings/me` (`{data,total,page,limit,totalPages}`).
class BookingPage {
  const BookingPage({
    required this.items,
    required this.page,
    required this.totalPages,
    required this.total,
  });

  final List<Booking> items;
  final int page;
  final int totalPages;
  final int total;

  bool get hasMore => page < totalPages;
}

/// booking-service statuses the passenger may still cancel.
const cancellableStatuses = {
  'PENDING_PAYMENT',
  'PAID',
  'ASSIGNED',
  'DRIVER_ON_WAY',
  'DRIVER_ARRIVED',
};

/// UI status (used by history filters/chips) → booking-service statuses.
const bookingStatusGroups = <String, List<String>>{
  'CONFIRMED': ['PENDING_PAYMENT', 'PAID', 'ASSIGNED'],
  'IN_PROGRESS': ['DRIVER_ON_WAY', 'DRIVER_ARRIVED', 'ON_BOARD'],
  'COMPLETED': ['COMPLETED'],
  'CANCELLED': ['CANCELLED_CLIENT', 'CANCELLED_SYSTEM', 'NO_SHOW', 'REFUNDED'],
};

/// Maps a booking-service status to the simplified status shown in the app.
String bookingDisplayStatus(String raw) {
  for (final entry in bookingStatusGroups.entries) {
    if (entry.value.contains(raw)) return entry.key;
  }
  return raw;
}

/// Decimal amounts arrive as JSON strings ("1.5000") or numbers.
double? parseAmount(Object? raw) {
  if (raw is num) return raw.toDouble();
  if (raw is String) return double.tryParse(raw);
  return null;
}
