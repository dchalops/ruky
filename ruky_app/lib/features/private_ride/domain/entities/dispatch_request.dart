import 'json_parsing.dart';
import '../../../../core/utils/plate_mask.dart';

/// Ride request as returned by `GET /api/v1/dispatch/request/:id`
/// (dispatch-service `RequestDetailResponse`, snake_case).
///
/// Status values: SEARCHING, ASSIGNED, DRIVER_ARRIVED, ON_TRIP, COMPLETED,
/// CANCELLED.
class DispatchRequest {
  const DispatchRequest({
    required this.requestId,
    required this.status,
    this.driver,
    this.vehicle,
    this.pickupETASeconds,
    this.fare,
    this.finalFare,
    this.promoDiscount = 0,
    this.currency = 'USD',
    this.tripDurationSeconds,
    this.distanceKm,
    this.originAddress,
    this.destAddress,
    this.originLat,
    this.originLng,
    this.destLat,
    this.destLng,
    this.cancelReason,
    this.cancelledBy,
    this.cancellationFee,
    this.scheduledAt,
    this.createdAt,
  });

  final String requestId;
  final String status;

  /// dispatch-service only knows the assigned driver's id; name/photo/rating
  /// and [vehicle] stay null until a driver-profile source is wired.
  final DriverInfo? driver;
  final VehicleInfo? vehicle;
  final int? pickupETASeconds;

  /// Upfront (quoted) fare.
  final double? fare;

  /// Fare to pay: set on completion, or after a confirmed destination change.
  final double? finalFare;

  /// Promotion voucher applied when the ride completed (paid by Ruky).
  final double promoDiscount;
  final String currency;
  final int? tripDurationSeconds;
  final double? distanceKm;
  final String? originAddress;
  final String? destAddress;
  final double? originLat;
  final double? originLng;
  final double? destLat;
  final double? destLng;
  final String? cancelReason;
  final String? cancelledBy;
  final double? cancellationFee;

  /// Scheduled ride ("carrera programada"): pickup time; null = on demand.
  final DateTime? scheduledAt;

  /// When the ride was requested (UTC).
  final DateTime? createdAt;

  bool get isScheduled => status == 'SCHEDULED';

  /// Amount the passenger pays per ADR-008 (upfront, unless destination changed).
  double? get payableFare => finalFare ?? fare;

  factory DispatchRequest.fromJson(Map<String, dynamic> json) {
    final driverId = parseString(json['driver_id']);
    return DispatchRequest(
      requestId: (json['request_id'] ?? json['id']) as String,
      status: json['status'] as String,
      driver: driverId != null ? DriverInfo.placeholder(driverId) : null,
      pickupETASeconds: parseInt(json['pickup_eta_seconds']),
      fare: parseDouble(json['fare']),
      finalFare: parseDouble(json['final_fare']),
      promoDiscount: parseDouble(json['promo_discount']) ?? 0,
      currency: json['currency'] as String? ?? 'USD',
      tripDurationSeconds: parseInt(json['trip_duration_seconds']),
      distanceKm: parseDouble(json['distance_km']),
      originAddress: parseString(json['origin_address']),
      destAddress: parseString(json['dest_address']),
      originLat: parseDouble(json['origin_lat']),
      originLng: parseDouble(json['origin_lng']),
      destLat: parseDouble(json['dest_lat']),
      destLng: parseDouble(json['dest_lng']),
      cancelReason: parseString(json['cancel_reason']),
      cancelledBy: parseString(json['cancelled_by']),
      cancellationFee: parseDouble(json['cancellation_fee']),
      scheduledAt: json['scheduled_at'] is String
          ? DateTime.tryParse(json['scheduled_at'] as String)?.toUtc()
          : null,
      createdAt: json['created_at'] is String
          ? DateTime.tryParse(json['created_at'] as String)?.toUtc()
          : null,
    );
  }

  DispatchRequest copyWith({
    String? requestId,
    String? status,
    DriverInfo? driver,
    VehicleInfo? vehicle,
    int? pickupETASeconds,
    double? fare,
    double? finalFare,
    String? currency,
    int? tripDurationSeconds,
    double? distanceKm,
    String? originAddress,
    String? destAddress,
    double? originLat,
    double? originLng,
    double? destLat,
    double? destLng,
    String? cancelReason,
    String? cancelledBy,
    double? cancellationFee,
    DateTime? scheduledAt,
  }) {
    return DispatchRequest(
      requestId: requestId ?? this.requestId,
      status: status ?? this.status,
      driver: driver ?? this.driver,
      vehicle: vehicle ?? this.vehicle,
      pickupETASeconds: pickupETASeconds ?? this.pickupETASeconds,
      fare: fare ?? this.fare,
      finalFare: finalFare ?? this.finalFare,
      promoDiscount: promoDiscount,
      currency: currency ?? this.currency,
      tripDurationSeconds: tripDurationSeconds ?? this.tripDurationSeconds,
      distanceKm: distanceKm ?? this.distanceKm,
      originAddress: originAddress ?? this.originAddress,
      destAddress: destAddress ?? this.destAddress,
      originLat: originLat ?? this.originLat,
      originLng: originLng ?? this.originLng,
      destLat: destLat ?? this.destLat,
      destLng: destLng ?? this.destLng,
      cancelReason: cancelReason ?? this.cancelReason,
      cancelledBy: cancelledBy ?? this.cancelledBy,
      cancellationFee: cancellationFee ?? this.cancellationFee,
      scheduledAt: scheduledAt ?? this.scheduledAt,
      createdAt: createdAt,
    );
  }

  /// Merges a fresh server snapshot, keeping client-only data (driver
  /// position, driver/vehicle profile) the server does not return.
  DispatchRequest mergeServer(DispatchRequest server) {
    final mergedDriver = server.driver == null
        ? null
        // Keep the live position from the WebSocket; fall back to the
        // server's when the socket has not delivered one.
        : (driver != null &&
                driver!.id == server.driver!.id &&
                driver!.lat != null
            ? driver
            : server.driver);
    return DispatchRequest(
      requestId: server.requestId,
      status: server.status,
      driver: mergedDriver,
      vehicle: mergedDriver == null ? null : vehicle,
      pickupETASeconds: pickupETASeconds ?? server.pickupETASeconds,
      fare: server.fare,
      finalFare: server.finalFare,
      currency: server.currency,
      tripDurationSeconds: server.tripDurationSeconds,
      distanceKm: server.distanceKm,
      originAddress: server.originAddress,
      destAddress: server.destAddress,
      originLat: server.originLat,
      originLng: server.originLng,
      destLat: server.destLat,
      destLng: server.destLng,
      cancelReason: server.cancelReason,
      cancelledBy: server.cancelledBy,
      cancellationFee: server.cancellationFee,
      scheduledAt: server.scheduledAt ?? scheduledAt,
    );
  }
}

class DriverInfo {
  const DriverInfo({
    required this.id,
    required this.name,
    required this.photoUrl,
    required this.rating,
    this.phone,
    this.lat,
    this.lng,
    this.heading,
  });

  /// Driver known only by id (dispatch-service does not expose profiles).
  factory DriverInfo.placeholder(String id) => DriverInfo(
        id: id,
        name: 'Tu conductor',
        photoUrl: '',
        rating: 5,
      );

  final String id;
  final String name;
  final String photoUrl;
  final double rating;
  final String? phone;
  final double? lat;
  final double? lng;
  final double? heading;

  factory DriverInfo.fromJson(Map<String, dynamic> json) {
    return DriverInfo(
      id: (json['id'] ?? json['driver_id']) as String,
      name: json['name'] as String? ?? 'Tu conductor',
      photoUrl:
          json['photo_url'] as String? ?? json['avatar_url'] as String? ?? '',
      rating: parseDouble(json['rating']) ?? 5.0,
      phone: json['phone'] as String?,
      lat: parseDouble(json['lat']),
      lng: parseDouble(json['lng']),
      heading: parseDouble(json['heading']),
    );
  }

  DriverInfo copyWith({
    String? id,
    String? name,
    String? photoUrl,
    double? rating,
    String? phone,
    double? lat,
    double? lng,
    double? heading,
  }) {
    return DriverInfo(
      id: id ?? this.id,
      name: name ?? this.name,
      photoUrl: photoUrl ?? this.photoUrl,
      rating: rating ?? this.rating,
      phone: phone ?? this.phone,
      lat: lat ?? this.lat,
      lng: lng ?? this.lng,
      heading: heading ?? this.heading,
    );
  }
}

class VehicleInfo {
  const VehicleInfo({
    required this.plate,
    required this.color,
    required this.model,
  });

  final String plate;
  final String color;
  final String model;

  factory VehicleInfo.fromJson(Map<String, dynamic> json) {
    return VehicleInfo(
      plate: maskPlate(json['plate'] as String?) ?? '',
      color: json['color'] as String? ?? '',
      model: json['model'] as String? ?? '',
    );
  }
}

/// Preview returned by `POST /api/v1/dispatch/request/:id/change-destination`.
/// Must be confirmed with [changeId] before [expiresAt] (60 s).
class DestinationChange {
  const DestinationChange({
    required this.changeId,
    required this.requestId,
    required this.newFare,
    required this.fareDelta,
    required this.newDurationSeconds,
    required this.newDistanceKm,
    required this.newDestLat,
    required this.newDestLng,
    required this.newDestAddress,
    this.currency = 'USD',
    this.expiresAt,
  });

  final String changeId;
  final String requestId;
  final double newFare;
  final double fareDelta;
  final int newDurationSeconds;
  final double newDistanceKm;
  final double newDestLat;
  final double newDestLng;
  final String newDestAddress;
  final String currency;
  final DateTime? expiresAt;

  factory DestinationChange.fromJson(Map<String, dynamic> json) {
    return DestinationChange(
      changeId: json['change_id'] as String,
      requestId: json['request_id'] as String? ?? '',
      newFare: parseDouble(json['new_total']) ?? 0,
      fareDelta: parseDouble(json['delta_fare']) ?? 0,
      newDurationSeconds: parseInt(json['new_duration_seconds']) ?? 0,
      newDistanceKm: parseDouble(json['new_distance_km']) ?? 0,
      newDestLat: parseDouble(json['new_dest_lat']) ?? 0,
      newDestLng: parseDouble(json['new_dest_lng']) ?? 0,
      newDestAddress: json['new_dest_address'] as String? ?? '',
      currency: json['currency'] as String? ?? 'USD',
      expiresAt: parseDateTime(json['expires_at']),
    );
  }
}

/// Response of `POST /api/v1/dispatch/request/:id/cancel`.
class CancelResult {
  const CancelResult({
    required this.status,
    required this.cancellationFee,
    required this.reason,
    this.currency = 'USD',
  });

  final String status;
  final double cancellationFee;
  final String reason;
  final String currency;

  factory CancelResult.fromJson(Map<String, dynamic> json) {
    return CancelResult(
      status: json['status'] as String? ?? 'CANCELLED',
      cancellationFee: parseDouble(json['cancellation_fee']) ?? 0,
      reason: json['reason'] as String? ?? '',
      currency: json['currency'] as String? ?? 'USD',
    );
  }
}
