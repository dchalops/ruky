class TrackingEvent {
  const TrackingEvent({
    required this.type,
    this.lat,
    this.lng,
    this.heading,
    this.speed,
    this.estimatedArrival,
    this.message,
  });

  final TrackingEventType type;
  final double? lat;
  final double? lng;
  final double? heading;
  final double? speed;
  final String? estimatedArrival;
  final String? message;

  /// location-service sends `{"type":"location_update","payload":{lat,lng,…}}`;
  /// the flat `{"type":"LOCATION_UPDATE","lat":…}` form is accepted too.
  factory TrackingEvent.fromJson(Map<String, dynamic> json) {
    final payload = json['payload'];
    final p = payload is Map<String, dynamic> ? payload : json;
    return TrackingEvent(
      type: TrackingEventType.fromString(json['type'] as String? ?? ''),
      lat: (p['lat'] as num?)?.toDouble(),
      lng: (p['lng'] as num?)?.toDouble(),
      heading: (p['heading'] as num?)?.toDouble(),
      speed: (p['speed'] as num?)?.toDouble(),
      estimatedArrival: p['estimatedArrival'] as String?,
      message: p['message'] as String?,
    );
  }
}

enum TrackingEventType {
  locationUpdate,
  driverArrived,
  tripStarted,
  tripCompleted,
  driverOnTheWay,
  unknown;

  static TrackingEventType fromString(String value) {
    switch (value.toUpperCase()) {
      case 'LOCATION_UPDATE':
        return TrackingEventType.locationUpdate;
      case 'DRIVER_ARRIVED':
        return TrackingEventType.driverArrived;
      case 'TRIP_STARTED':
        return TrackingEventType.tripStarted;
      case 'TRIP_COMPLETED':
        return TrackingEventType.tripCompleted;
      case 'DRIVER_ON_THE_WAY':
        return TrackingEventType.driverOnTheWay;
      default:
        return TrackingEventType.unknown;
    }
  }
}

class DriverLocation {
  const DriverLocation({
    required this.lat,
    required this.lng,
    this.heading,
    this.speed,
  });

  final double lat;
  final double lng;
  final double? heading;
  final double? speed;
}
