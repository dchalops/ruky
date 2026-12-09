/// A passenger payment method (payment-service `GET /api/v1/payments/methods`).
///
/// [id] is payment-service's stable internal UUID (the value sent as
/// `paymentMethodId` to booking-service). The list always includes cash
/// (`type: CASH`, no last4) next to the saved cards (`type: CARD`).
class PaymentMethod {
  const PaymentMethod({
    required this.id,
    required this.type,
    required this.last4,
    required this.brand,
    required this.isDefault,
    this.expiryMonth,
    this.expiryYear,
  });

  final String id;
  final String type;
  final String last4;
  final String brand;
  final bool isDefault;
  final int? expiryMonth;
  final int? expiryYear;

  bool get isCash => type.toUpperCase() == 'CASH';

  String get displayExpiry {
    if (expiryMonth == null || expiryYear == null) return '';
    return '${expiryMonth.toString().padLeft(2, '0')}/${expiryYear! % 100}';
  }

  factory PaymentMethod.fromJson(Map<String, dynamic> json) {
    return PaymentMethod(
      id: json['id'] as String,
      type: json['type'] as String? ?? 'CARD',
      last4: json['last4'] as String? ?? '',
      brand: json['brand'] as String? ?? 'unknown',
      isDefault: json['isDefault'] as bool? ?? false,
      expiryMonth: json['expiryMonth'] as int?,
      expiryYear: json['expiryYear'] as int?,
    );
  }
}

class EmergencyContact {
  const EmergencyContact({
    required this.id,
    required this.name,
    required this.phone,
    required this.relationship,
    this.isPrimary = false,
  });

  final String id;
  final String name;
  final String phone;
  final String relationship;
  final bool isPrimary;

  factory EmergencyContact.fromJson(Map<String, dynamic> json) {
    return EmergencyContact(
      id: json['id'] as String,
      name: json['name'] as String,
      phone: json['phone'] as String,
      relationship: json['relationship'] as String? ?? '',
      isPrimary: json['isPrimary'] as bool? ?? false,
    );
  }
}

class FavoriteLocation {
  const FavoriteLocation({
    required this.id,
    required this.label,
    required this.address,
    required this.lat,
    required this.lng,
  });

  final String id;
  final String label;
  final String address;
  final double lat;
  final double lng;

  factory FavoriteLocation.fromJson(Map<String, dynamic> json) {
    return FavoriteLocation(
      id: json['id'] as String,
      label: json['label'] as String,
      address: json['address'] as String? ?? '',
      lat: (json['lat'] as num).toDouble(),
      lng: (json['lng'] as num).toDouble(),
    );
  }
}
