import 'json_parsing.dart';

/// Response of `POST /api/v1/dispatch/quote` (dispatch-service, snake_case).
///
/// Money fields may arrive as JSON numbers or decimal strings ("7.40").
class DispatchQuote {
  const DispatchQuote({
    required this.quoteId,
    required this.pickupETASeconds,
    required this.tripDurationSeconds,
    required this.distanceKm,
    required this.fare,
    required this.currency,
    required this.breakdown,
    required this.surgeMultiplier,
    required this.expiresAt,
    this.driversNearby = 1,
    this.searchWindowMinutes = 5,
  });

  final String quoteId;
  final int pickupETASeconds;
  final int tripDurationSeconds;
  final double distanceKm;
  final double fare;
  final String currency;
  final FareBreakdown breakdown;
  final double surgeMultiplier;
  final DateTime expiresAt;

  /// Online drivers near the pickup when quoted. With 0 the ride can still be
  /// requested: it keeps searching for [searchWindowMinutes] (admin setting).
  final int driversNearby;
  final int searchWindowMinutes;

  factory DispatchQuote.fromJson(Map<String, dynamic> json) {
    return DispatchQuote(
      quoteId: json['quote_id'] as String,
      pickupETASeconds: parseInt(json['pickup_eta_seconds']) ?? 0,
      tripDurationSeconds: parseInt(json['trip_duration_seconds']) ?? 0,
      distanceKm: parseDouble(json['distance_km']) ?? 0,
      fare: parseDouble(json['fare']) ?? 0,
      currency: json['currency'] as String? ?? 'USD',
      breakdown: json['breakdown'] is Map
          ? FareBreakdown.fromJson(
              Map<String, dynamic>.from(json['breakdown'] as Map),
            )
          : const FareBreakdown(baseFare: 0, perKmCharge: 0, perMinCharge: 0),
      surgeMultiplier: parseDouble(json['surge_multiplier']) ?? 1.0,
      expiresAt: parseDateTime(json['expires_at']) ??
          DateTime.now().add(const Duration(seconds: 90)),
      driversNearby: parseInt(json['drivers_nearby']) ?? 1,
      searchWindowMinutes: parseInt(json['search_window_minutes']) ?? 5,
    );
  }

  DispatchQuote copyWith({
    String? quoteId,
    int? pickupETASeconds,
    int? tripDurationSeconds,
    double? distanceKm,
    double? fare,
    String? currency,
    FareBreakdown? breakdown,
    double? surgeMultiplier,
    DateTime? expiresAt,
  }) {
    return DispatchQuote(
      quoteId: quoteId ?? this.quoteId,
      pickupETASeconds: pickupETASeconds ?? this.pickupETASeconds,
      tripDurationSeconds: tripDurationSeconds ?? this.tripDurationSeconds,
      distanceKm: distanceKm ?? this.distanceKm,
      fare: fare ?? this.fare,
      currency: currency ?? this.currency,
      breakdown: breakdown ?? this.breakdown,
      surgeMultiplier: surgeMultiplier ?? this.surgeMultiplier,
      expiresAt: expiresAt ?? this.expiresAt,
      driversNearby: driversNearby,
      searchWindowMinutes: searchWindowMinutes,
    );
  }
}

class FareBreakdown {
  const FareBreakdown({
    required this.baseFare,
    required this.perKmCharge,
    required this.perMinCharge,
    this.surgeCharge = 0,
    this.nightSurcharge = 0,
    this.airportFee = 0,
    this.platformFee = 0,
  });

  final double baseFare;
  final double perKmCharge;
  final double perMinCharge;
  final double surgeCharge;
  final double nightSurcharge;
  final double airportFee;
  final double platformFee;

  factory FareBreakdown.fromJson(Map<String, dynamic> json) {
    return FareBreakdown(
      baseFare: parseDouble(json['base_fare']) ?? 0,
      perKmCharge: parseDouble(json['per_km_charge']) ?? 0,
      perMinCharge: parseDouble(json['per_min_charge']) ?? 0,
      surgeCharge: parseDouble(json['surge_charge']) ?? 0,
      nightSurcharge: parseDouble(json['night_surcharge']) ?? 0,
      airportFee: parseDouble(json['airport_fee']) ?? 0,
      platformFee: parseDouble(json['platform_fee']) ?? 0,
    );
  }
}
