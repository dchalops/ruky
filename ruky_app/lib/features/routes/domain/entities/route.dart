import '../../../../core/utils/plate_mask.dart';

/// Route as served by catalog-service (`/api/v1/routes/nearby`,
/// `/api/v1/routes/search`, `/api/v1/routes/:id`).
///
/// List endpoints return summaries (no `stops`, but `stopsCount`); the detail
/// endpoint also returns the ordered `stops` and the encoded `polyline`.
class AppRoute {
  const AppRoute({
    required this.id,
    required this.name,
    required this.shortName,
    required this.categoryId,
    required this.categoryName,
    required this.pricePerSeat,
    required this.stops,
    this.originName = '',
    this.destinationName = '',
    this.stopsCount = 0,
    this.distanceKm,
    this.distanceMeters,
    this.polyline,
    this.estimatedDurationMinutes,
    this.operatingHours,
  });

  final String id;
  final String name;
  final String shortName;
  final String categoryId;
  final String categoryName;

  /// Reference fare per seat (USD). `0` when the route has no fare configured;
  /// the binding fare is quoted by pricing-service when booking.
  final double pricePerSeat;
  final List<RouteStop> stops;
  final String originName;
  final String destinationName;
  final int stopsCount;
  final double? distanceKm;

  /// Distance from the search point (nearby search only).
  final int? distanceMeters;
  final String? polyline;
  final int? estimatedDurationMinutes;
  final String? operatingHours;

  bool get hasPrice => pricePerSeat > 0;

  String get priceLabel =>
      hasPrice ? '\$${pricePerSeat.toStringAsFixed(2)}' : 'Por confirmar';

  /// Short badge text: the configured short name or the route initials.
  String get badge {
    if (shortName.isNotEmpty) return shortName;
    final initials = name
        .split(RegExp(r'[\s\-]+'))
        .where((w) => w.isNotEmpty)
        .take(3)
        .map((w) => w[0].toUpperCase())
        .join();
    return initials.isEmpty ? '?' : initials;
  }

  String get endpointsLabel =>
      originName.isNotEmpty && destinationName.isNotEmpty
          ? '$originName → $destinationName'
          : '';

  factory AppRoute.fromJson(Map<String, dynamic> json) {
    final category = json['category'] as Map<String, dynamic>?;
    final stops = (json['stops'] as List<dynamic>?)
            ?.map((e) => RouteStop.fromJson(e as Map<String, dynamic>))
            .toList() ??
        <RouteStop>[];
    return AppRoute(
      id: json['id'] as String,
      name: json['name'] as String,
      shortName: json['shortName'] as String? ?? '',
      categoryId:
          json['categoryId'] as String? ?? category?['id'] as String? ?? '',
      categoryName:
          json['categoryName'] as String? ?? category?['name'] as String? ?? '',
      pricePerSeat: _toDouble(json['pricePerSeat']) ?? 0,
      stops: stops,
      originName: json['originName'] as String? ?? '',
      destinationName: json['destinationName'] as String? ?? '',
      stopsCount: (json['stopsCount'] as num?)?.toInt() ?? stops.length,
      distanceKm: _toDouble(json['distanceKm']),
      distanceMeters: (json['distanceMeters'] as num?)?.toInt(),
      polyline: json['polyline'] as String?,
      estimatedDurationMinutes: ((json['estimatedDurationMin'] ??
              json['estimatedDurationMinutes']) as num?)
          ?.toInt(),
      operatingHours: json['operatingHours'] as String?,
    );
  }
}

class RouteStop {
  const RouteStop({
    required this.id,
    required this.name,
    required this.lat,
    required this.lng,
    required this.order,
    this.referencePoint,
  });

  final String id;
  final String name;
  final double lat;
  final double lng;

  /// Stop sequence along the route (catalog `sequence`).
  final int order;

  /// Address / reference point (catalog `address`).
  final String? referencePoint;

  factory RouteStop.fromJson(Map<String, dynamic> json) {
    return RouteStop(
      id: json['id'] as String,
      name: json['name'] as String,
      lat: (json['lat'] as num).toDouble(),
      lng: (json['lng'] as num).toDouble(),
      order: ((json['sequence'] ?? json['order']) as num?)?.toInt() ?? 0,
      referencePoint:
          json['address'] as String? ?? json['referencePoint'] as String?,
    );
  }
}

/// Schedule operating on a given date
/// (`GET /api/v1/routes/:routeId/schedules?date=YYYY-MM-DD`).
class RouteSchedule {
  const RouteSchedule({
    required this.id,
    required this.departureTime,
    required this.availableSeats,
    this.routeId,
    this.arrivalTime,
    this.capacity,
    this.date,
    this.driverName,
    this.vehiclePlate,
  });

  /// Catalog schedule id — the `scheduleId` a booking is created with.
  final String id;
  final String departureTime;
  final int availableSeats;
  final String? routeId;
  final String? arrivalTime;
  final int? capacity;

  /// Requested travel date (YYYY-MM-DD).
  final String? date;
  final String? driverName;
  final String? vehiclePlate;

  factory RouteSchedule.fromJson(Map<String, dynamic> json) {
    final capacity = (json['capacity'] as num?)?.toInt();
    return RouteSchedule(
      id: (json['id'] ?? json['scheduleId']) as String,
      departureTime: json['departureTime'] as String,
      availableSeats:
          (json['availableSeats'] as num?)?.toInt() ?? capacity ?? 0,
      routeId: json['routeId'] as String?,
      arrivalTime: json['arrivalTime'] as String?,
      capacity: capacity,
      date: json['date'] as String?,
      driverName: json['driverName'] as String?,
      vehiclePlate: maskPlate(json['vehiclePlate'] as String?),
    );
  }
}

double? _toDouble(Object? value) {
  if (value == null) return null;
  if (value is num) return value.toDouble();
  if (value is String) return double.tryParse(value);
  return null;
}
