/// Private trip as returned by dispatch-service `GET /api/v1/dispatch/trips/:id`
/// and by every trip action (`/arrive`, `/start`, `/complete`, `/cancel`).
/// The payload is snake_case (`RequestDetailResponse`).
class PrivateTrip {
  const PrivateTrip({
    required this.requestId,
    required this.status,
    required this.passengerName,
    this.passengerPhone,
    required this.pickupLat,
    required this.pickupLng,
    required this.pickupAddress,
    required this.destLat,
    required this.destLng,
    required this.destAddress,
    required this.fare,
    this.currency = 'USD',
    this.cancelReason,
    this.arrivedAt,
    this.promoDiscount = 0,
    this.paymentMethodId,
  });

  /// How the passenger pays (always to the driver): cash, or transfer to the
  /// driver (payment-service TRANSFER id). Ruky's commission becomes debt.
  final String? paymentMethodId;
  bool get paysByTransfer => paymentMethodId?.startsWith('7a540000') ?? false;
  String get paymentLabel => paysByTransfer ? 'Transferencia a tu cuenta' : 'Efectivo';

  /// Promotion voucher paid by Ruky: collect [fare] - [promoDiscount] in cash.
  final double promoDiscount;

  double get amountToCollect =>
      (fare - promoDiscount).clamp(0, double.infinity).toDouble();

  final String requestId;

  /// SEARCHING, ASSIGNED, DRIVER_ARRIVED, ON_TRIP, COMPLETED, CANCELLED
  final String status;

  /// dispatch-service does not expose passenger profiles; defaults to
  /// "Pasajero" until a profile source is wired.
  final String passengerName;
  final String? passengerPhone;
  final double pickupLat;
  final double pickupLng;
  final String pickupAddress;
  final double destLat;
  final double destLng;
  final String destAddress;

  /// Amount the passenger pays (upfront fare, or re-quoted total after a
  /// confirmed destination change).
  final double fare;
  final String currency;
  final String? cancelReason;
  final DateTime? arrivedAt;

  factory PrivateTrip.fromJson(Map<String, dynamic> json) {
    return PrivateTrip(
      requestId: (json['request_id'] ?? json['id']) as String,
      status: json['status'] as String,
      passengerName: json['passenger_name'] as String? ?? 'Pasajero',
      passengerPhone: json['passenger_phone'] as String?,
      pickupLat: _toDouble(json['origin_lat']) ?? 0,
      pickupLng: _toDouble(json['origin_lng']) ?? 0,
      pickupAddress: json['origin_address'] as String? ?? '',
      destLat: _toDouble(json['dest_lat']) ?? 0,
      destLng: _toDouble(json['dest_lng']) ?? 0,
      destAddress: json['dest_address'] as String? ?? '',
      fare: _toDouble(json['final_fare']) ?? _toDouble(json['fare']) ?? 0,
      currency: json['currency'] as String? ?? 'USD',
      cancelReason: json['cancel_reason'] as String?,
      promoDiscount: _toDouble(json['promo_discount']) ?? 0,
      paymentMethodId: json['payment_method_id'] as String?,
      arrivedAt: json['arrived_at'] is String
          ? DateTime.tryParse(json['arrived_at'] as String)
          : null,
    );
  }

  PrivateTrip copyWith({
    String? requestId,
    String? status,
    String? passengerName,
    String? passengerPhone,
    double? pickupLat,
    double? pickupLng,
    String? pickupAddress,
    double? destLat,
    double? destLng,
    String? destAddress,
    double? fare,
    String? currency,
    String? cancelReason,
    DateTime? arrivedAt,
  }) {
    return PrivateTrip(
      requestId: requestId ?? this.requestId,
      status: status ?? this.status,
      passengerName: passengerName ?? this.passengerName,
      passengerPhone: passengerPhone ?? this.passengerPhone,
      pickupLat: pickupLat ?? this.pickupLat,
      pickupLng: pickupLng ?? this.pickupLng,
      pickupAddress: pickupAddress ?? this.pickupAddress,
      destLat: destLat ?? this.destLat,
      destLng: destLng ?? this.destLng,
      destAddress: destAddress ?? this.destAddress,
      fare: fare ?? this.fare,
      currency: currency ?? this.currency,
      cancelReason: cancelReason ?? this.cancelReason,
      arrivedAt: arrivedAt ?? this.arrivedAt,
      promoDiscount: promoDiscount,
      paymentMethodId: paymentMethodId,
    );
  }
}

double? _toDouble(Object? value) {
  if (value is num) return value.toDouble();
  if (value is String) return double.tryParse(value);
  return null;
}
