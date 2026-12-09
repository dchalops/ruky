import '../../../booking/domain/entities/booking.dart';
import '../../../../core/utils/plate_mask.dart';

class TripDetail {
  const TripDetail({
    required this.id,
    required this.bookingId,
    required this.routeId,
    required this.routeName,
    required this.status,
    required this.totalAmount,
    required this.passengers,
    this.boardingStopName,
    this.alightingStopName,
    this.driverName,
    this.vehiclePlate,
    this.departureTime,
    this.arrivalTime,
    this.polyline,
    this.hasRating = false,
    this.paymentId,
    this.fareBreakdown,
    this.createdAt,
    this.rawStatus,
    this.departureDate,
    this.currency = 'USD',
  });

  final String id;
  final String bookingId;
  final String routeId;
  final String routeName;
  final String status;
  final double totalAmount;
  final int passengers;
  final String? boardingStopName;
  final String? alightingStopName;
  final String? driverName;
  final String? vehiclePlate;
  final String? departureTime;
  final String? arrivalTime;
  final String? polyline;
  final bool hasRating;
  final String? paymentId;
  final FareBreakdown? fareBreakdown;
  final DateTime? createdAt;

  /// booking-service status (PENDING_PAYMENT ... REFUNDED).
  final String? rawStatus;
  final String? departureDate; // yyyy-MM-dd
  final String currency;

  bool get canCancel =>
      rawStatus != null && cancellableStatuses.contains(rawStatus);

  /// Unit assigned or trip under way: the live map makes sense.
  bool get canTrack => const {
        'ASSIGNED',
        'DRIVER_ON_WAY',
        'DRIVER_ARRIVED',
        'ON_BOARD',
      }.contains(rawStatus);

  /// Built from booking-service `BookingView` (GET /api/v1/bookings/:id).
  factory TripDetail.fromBooking(Booking b) {
    return TripDetail(
      id: b.id,
      bookingId: b.id,
      routeId: b.routeId,
      routeName: b.routeName ?? 'Viaje',
      status: b.status,
      rawStatus: b.rawStatus,
      totalAmount: b.totalAmount,
      currency: b.currency,
      passengers: b.passengers,
      boardingStopName: b.boardingStopName,
      alightingStopName: b.alightingStopName,
      driverName: b.driverName,
      vehiclePlate: b.vehiclePlate,
      departureDate: b.departureDate,
      departureTime: [
        b.departureDate,
        b.departureTime,
      ].whereType<String>().join(' '),
      paymentId: b.paymentId,
      createdAt: b.createdAt,
    );
  }

  factory TripDetail.fromJson(Map<String, dynamic> json) {
    return TripDetail(
      id: json['id'] as String,
      bookingId: json['bookingId'] as String? ?? json['id'] as String,
      routeId: json['routeId'] as String,
      routeName: json['routeName'] as String? ?? '',
      status: json['status'] as String,
      totalAmount: parseAmount(json['totalAmount']) ?? 0,
      passengers: json['passengers'] as int? ?? 1,
      boardingStopName: json['boardingStopName'] as String?,
      alightingStopName: json['alightingStopName'] as String?,
      driverName: json['driverName'] as String?,
      vehiclePlate: maskPlate(json['vehiclePlate'] as String?),
      departureTime: json['departureTime'] as String?,
      arrivalTime: json['arrivalTime'] as String?,
      polyline: json['polyline'] as String?,
      hasRating: json['hasRating'] as bool? ?? false,
      paymentId: json['paymentId'] as String?,
      fareBreakdown: json['fareBreakdown'] != null
          ? FareBreakdown.fromJson(
              json['fareBreakdown'] as Map<String, dynamic>)
          : null,
      createdAt: json['createdAt'] != null
          ? DateTime.parse(json['createdAt'] as String)
          : null,
    );
  }
}

class FareBreakdown {
  const FareBreakdown({
    required this.baseFare,
    required this.platformFee,
    required this.total,
    this.tip,
  });

  final double baseFare;
  final double platformFee;
  final double total;
  final double? tip;

  factory FareBreakdown.fromJson(Map<String, dynamic> json) {
    return FareBreakdown(
      baseFare: (json['baseFare'] as num).toDouble(),
      platformFee: (json['platformFee'] as num).toDouble(),
      total: (json['total'] as num).toDouble(),
      tip: (json['tip'] as num?)?.toDouble(),
    );
  }
}
