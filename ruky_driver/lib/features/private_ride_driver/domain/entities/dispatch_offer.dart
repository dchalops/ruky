class DispatchOffer {
  const DispatchOffer({
    required this.offerId,
    required this.requestId,
    required this.passengerName,
    this.passengerPhotoUrl,
    required this.pickupAddress,
    required this.dropoffAddress,
    required this.estimatedFare,
    required this.distanceKm,
    required this.pickupETASeconds,
    required this.pickupLat,
    required this.pickupLng,
    required this.destLat,
    required this.destLng,
    required this.expiresAt,
  });

  final String offerId;
  final String requestId;
  final String passengerName;
  final String? passengerPhotoUrl;
  final String pickupAddress;
  final String dropoffAddress;
  final double estimatedFare;
  final double distanceKm;
  final int pickupETASeconds;
  final double pickupLat;
  final double pickupLng;
  final double destLat;
  final double destLng;
  final DateTime expiresAt;

  /// Parses an offer from the `dispatch.new_offer` event payload (snake_case:
  /// offer_id, request_id, pickup_address, dest_address, estimated_fare,
  /// distance_km, pickup_eta_seconds, pickup_lat/lng, dest_lat/lng,
  /// expires_at) as relayed in push `data` (all values may be strings).
  /// Legacy camelCase keys are still accepted.
  factory DispatchOffer.fromJson(Map<String, dynamic> json) {
    Object? pick(String snake, String camel) => json[snake] ?? json[camel];
    double toDouble(Object? v) =>
        v is num ? v.toDouble() : double.tryParse(v?.toString() ?? '') ?? 0;

    final expires = pick('expires_at', 'expiresAt');
    final eta = pick('pickup_eta_seconds', 'pickupETASeconds');
    return DispatchOffer(
      offerId: pick('offer_id', 'offerId') as String,
      requestId: pick('request_id', 'requestId') as String,
      passengerName:
          pick('passenger_name', 'passengerName') as String? ?? 'Pasajero',
      passengerPhotoUrl:
          pick('passenger_photo_url', 'passengerPhotoUrl') as String?,
      pickupAddress: pick('pickup_address', 'pickupAddress') as String? ?? '',
      dropoffAddress:
          (json['dest_address'] ?? json['dropoffAddress']) as String? ?? '',
      estimatedFare: toDouble(pick('estimated_fare', 'estimatedFare')),
      distanceKm: toDouble(pick('distance_km', 'distanceKm')),
      pickupETASeconds:
          eta is int ? eta : int.tryParse(eta?.toString() ?? '') ?? 0,
      pickupLat: toDouble(pick('pickup_lat', 'pickupLat')),
      pickupLng: toDouble(pick('pickup_lng', 'pickupLng')),
      destLat: toDouble(pick('dest_lat', 'destLat')),
      destLng: toDouble(pick('dest_lng', 'destLng')),
      expiresAt: DateTime.tryParse(expires?.toString() ?? '') ??
          DateTime.now().add(const Duration(seconds: 20)),
    );
  }

  Map<String, dynamic> toJson() => {
        'offerId': offerId,
        'requestId': requestId,
        'passengerName': passengerName,
        'passengerPhotoUrl': passengerPhotoUrl,
        'pickupAddress': pickupAddress,
        'dropoffAddress': dropoffAddress,
        'estimatedFare': estimatedFare,
        'distanceKm': distanceKm,
        'pickupETASeconds': pickupETASeconds,
        'pickupLat': pickupLat,
        'pickupLng': pickupLng,
        'destLat': destLat,
        'destLng': destLng,
        'expiresAt': expiresAt.toIso8601String(),
      };
}
