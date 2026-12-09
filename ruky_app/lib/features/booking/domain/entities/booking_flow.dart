import 'booking.dart';
import '../../../../core/utils/plate_mask.dart';

/// A route stop (catalog-service `GET /api/v1/routes/:id/stops`).
class BookingStop {
  const BookingStop({
    required this.id,
    required this.name,
    required this.sequence,
    this.address,
    this.lat,
    this.lng,
  });

  final String id;
  final String name;
  final int sequence;
  final String? address;
  final double? lat;
  final double? lng;

  factory BookingStop.fromJson(Map<String, dynamic> json) {
    return BookingStop(
      id: json['id'] as String,
      name: json['name'] as String? ?? 'Parada',
      sequence: (json['sequence'] ?? json['order']) as int? ?? 0,
      address: (json['address'] ?? json['referencePoint']) as String?,
      lat: (json['lat'] as num?)?.toDouble(),
      lng: (json['lng'] as num?)?.toDouble(),
    );
  }
}

/// A schedule operating on a date
/// (catalog-service `GET /api/v1/routes/:id/availability?date=`).
class BookingScheduleOption {
  const BookingScheduleOption({
    required this.scheduleId,
    required this.departureTime,
    this.arrivalTime,
    this.capacity,
  });

  final String scheduleId;
  final String departureTime; // HH:mm
  final String? arrivalTime;
  final int? capacity;

  factory BookingScheduleOption.fromJson(Map<String, dynamic> json) {
    return BookingScheduleOption(
      scheduleId: (json['scheduleId'] ?? json['id']) as String,
      departureTime: json['departureTime'] as String? ?? '',
      arrivalTime: json['arrivalTime'] as String?,
      capacity: json['capacity'] as int?,
    );
  }
}

/// Shared fare quote (pricing-service). Its id is sent as `fareQuoteId`.
class FareQuote {
  const FareQuote({
    required this.id,
    required this.totalFare,
    required this.farePerSeat,
    required this.currency,
    this.expiresAt,
  });

  final String id;
  final double totalFare;
  final double farePerSeat;
  final String currency;
  final DateTime? expiresAt;

  bool get isExpired => expiresAt != null && DateTime.now().isAfter(expiresAt!);

  factory FareQuote.fromJson(Map<String, dynamic> json) {
    return FareQuote(
      id: json['id'] as String,
      totalFare: parseAmount(json['totalFare']) ?? 0,
      farePerSeat: parseAmount(json['farePerSeat']) ?? 0,
      currency: json['currency'] as String? ?? 'USD',
      expiresAt: json['expiresAt'] != null
          ? DateTime.tryParse(json['expiresAt'] as String)
          : null,
    );
  }
}

/// A saved payment method (payment-service `GET /api/v1/payments/methods`).
class BookingPaymentMethod {
  const BookingPaymentMethod({
    required this.id,
    required this.type,
    this.brand,
    this.last4,
    this.isDefault = false,
    this.instructions,
    this.balance,
  });

  final String id;
  final String type;
  final String? brand;
  final String? last4;
  final bool isDefault;

  /// TRANSFER: bank account to transfer to (set by staff in the panel).
  final String? instructions;

  bool get isTransfer => type.toUpperCase() == 'TRANSFER';
  bool get isWallet => type.toUpperCase() == 'WALLET';

  /// WALLET: available balance (must cover the whole fare).
  final double? balance;
  bool get isCash => type.toUpperCase() == 'CASH';

  String get label {
    if (isCash) return 'Efectivo';
    if (isTransfer) return 'Transferencia bancaria';
    if (isWallet) return 'Saldo a favor';
    final b = (brand ?? 'Tarjeta').toUpperCase();
    return last4 != null ? '$b •••• $last4' : b;
  }

  factory BookingPaymentMethod.fromJson(Map<String, dynamic> json) {
    return BookingPaymentMethod(
      id: json['id'] as String,
      type: json['type'] as String? ?? 'CARD',
      brand: json['brand'] as String?,
      last4: json['last4'] as String?,
      isDefault: json['isDefault'] as bool? ?? false,
      instructions: json['instructions'] as String?,
      balance: (json['balance'] as num?)?.toDouble(),
    );
  }
}

/// What can be booked on a schedule+date
/// (booking-service `GET /api/v1/bookings/seat-map`).
///
/// [units] are the vehicles of the drivers who took this schedule and still
/// have free seats (the passenger picks one and its seats). Without units the
/// passenger books a place in the waiting pool: no vehicle nor seat number
/// until a driver takes the route (up to 3 h before departure).
class SeatMap {
  const SeatMap({
    required this.units,
    required this.waitingPassengers,
    required this.minPassengers,
    required this.waitingClosed,
    required this.closed,
    this.applicationDeadline,
  });

  final List<UnitSeatMap> units;
  final int waitingPassengers;
  final int minPassengers;
  final bool waitingClosed;
  final bool closed;
  final DateTime? applicationDeadline;

  bool get hasUnits => units.isNotEmpty;

  UnitSeatMap? unitById(String? id) =>
      units.where((u) => u.tripInstanceId == id).firstOrNull;

  factory SeatMap.fromJson(Map<String, dynamic> json) {
    final deadline = json['applicationDeadline'] as String?;
    return SeatMap(
      units: ((json['units'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .map(UnitSeatMap.fromJson)
          .toList(),
      waitingPassengers: (json['waitingPassengers'] as num?)?.toInt() ?? 0,
      minPassengers: (json['minPassengers'] as num?)?.toInt() ?? 3,
      waitingClosed: json['waitingClosed'] as bool? ?? false,
      closed: json['closed'] as bool? ?? false,
      applicationDeadline:
          deadline != null ? DateTime.tryParse(deadline) : null,
    );
  }
}

/// One unit's seats. Seats are numbered 1..capacity: 1 is the front
/// passenger seat, then the rear rows from left to right.
class UnitSeatMap {
  const UnitSeatMap({
    required this.tripInstanceId,
    required this.capacity,
    required this.occupiedSeats,
    required this.passengers,
    this.unit,
    this.inProgress = false,
  });

  final String tripInstanceId;
  final int capacity;
  final Set<int> occupiedSeats;
  final int passengers;
  final UnitInfo? unit;

  /// Already on its way, can still pick the passenger up at their stop.
  final bool inProgress;

  int get availableSeats => capacity - occupiedSeats.length;
  bool isFree(int seat) => !occupiedSeats.contains(seat);

  factory UnitSeatMap.fromJson(Map<String, dynamic> json) {
    final unit = json['unit'];
    return UnitSeatMap(
      tripInstanceId: json['tripInstanceId'] as String,
      capacity: (json['capacity'] as num?)?.toInt() ?? 4,
      occupiedSeats: ((json['occupiedSeats'] as List<dynamic>?) ?? const [])
          .map((e) => (e as num).toInt())
          .toSet(),
      passengers: (json['passengers'] as num?)?.toInt() ?? 0,
      unit: unit is Map<String, dynamic> ? UnitInfo.fromJson(unit) : null,
      inProgress: json['inProgress'] as bool? ?? false,
    );
  }
}

/// Vehicle + driver serving the trip. [tentative] means matching's preview:
/// the unit is confirmed when the booking is created.
class UnitInfo {
  const UnitInfo({required this.tentative, this.vehicle, this.driver});

  final bool tentative;
  final UnitVehicle? vehicle;
  final UnitDriver? driver;

  factory UnitInfo.fromJson(Map<String, dynamic> json) {
    final v = json['vehicle'];
    final d = json['driver'];
    return UnitInfo(
      tentative: (json['status'] as String?)?.toUpperCase() == 'TENTATIVE',
      vehicle: v is Map<String, dynamic> ? UnitVehicle.fromJson(v) : null,
      driver: d is Map<String, dynamic> ? UnitDriver.fromJson(d) : null,
    );
  }
}

class UnitVehicle {
  const UnitVehicle({
    required this.plate,
    required this.brand,
    required this.model,
    required this.color,
    this.year,
    this.photoUrl,
  });

  final String plate;
  final String brand;
  final String model;
  final String color;
  final int? year;
  final String? photoUrl;

  String get title => [brand, model].where((s) => s.isNotEmpty).join(' ');

  factory UnitVehicle.fromJson(Map<String, dynamic> json) {
    return UnitVehicle(
      plate: maskPlate(json['plate'] as String?) ?? '',
      brand: json['brand'] as String? ?? '',
      model: json['model'] as String? ?? '',
      color: json['color'] as String? ?? '',
      year: (json['year'] as num?)?.toInt(),
      photoUrl: json['photoUrl'] as String?,
    );
  }
}

class UnitDriver {
  const UnitDriver({
    required this.displayName,
    this.avatarUrl,
    this.rating,
    this.totalTrips = 0,
  });

  final String displayName;
  final String? avatarUrl;
  final double? rating;
  final int totalTrips;

  String get initials {
    final parts = displayName.replaceAll('.', '').split(' ')
      ..removeWhere((p) => p.isEmpty);
    return parts.take(2).map((p) => p[0].toUpperCase()).join();
  }

  factory UnitDriver.fromJson(Map<String, dynamic> json) {
    return UnitDriver(
      displayName: json['displayName'] as String? ?? 'Conductor',
      avatarUrl: json['avatarUrl'] as String?,
      rating: parseAmount(json['rating']),
      totalTrips: (json['totalTrips'] as num?)?.toInt() ?? 0,
    );
  }
}

/// Everything `POST /api/v1/bookings` needs.
class CreateBookingParams {
  const CreateBookingParams({
    required this.routeId,
    required this.scheduleId,
    required this.date,
    required this.seats,
    required this.pickupStopId,
    required this.dropoffStopId,
    required this.fareQuoteId,
    required this.paymentMethodId,
    this.seatNumbers = const [],
    this.tripInstanceId,
    this.passengerNotes,
    this.transferReference,
    this.transferReceiptId,
  });

  final String routeId;
  final String scheduleId;
  final String date; // yyyy-MM-dd
  final int seats; // 1-4

  /// Chosen seats (as many as [seats]); empty means booking-service assigns.
  final List<int> seatNumbers;

  /// Unit (driver trip) chosen in the seat map; null → waiting pool.
  final String? tripInstanceId;
  final String pickupStopId;
  final String dropoffStopId;
  final String fareQuoteId;
  final String paymentMethodId;
  final String? passengerNotes;

  /// Bank transfer proof: the transfer number and/or the uploaded receipt
  /// (`POST /payments/transfer-receipts` → receiptId).
  final String? transferReference;
  final String? transferReceiptId;

  /// Same intent → same Idempotency-Key (safe retries).
  String get signature => [
        routeId,
        scheduleId,
        date,
        seats,
        seatNumbers.join(','),
        tripInstanceId ?? '',
        pickupStopId,
        dropoffStopId,
        fareQuoteId,
        paymentMethodId,
        passengerNotes ?? '',
        transferReference ?? '',
        transferReceiptId ?? '',
      ].join('|');
}

/// Result of `POST /api/v1/bookings`.
class CreatedBooking {
  const CreatedBooking({
    required this.bookingId,
    required this.status,
    required this.lockedFare,
    this.departureDate,
    this.departureTime,
    this.seatNumbers = const [],
    this.pendingUnit = false,
  });

  final String bookingId;
  final String status;
  final double lockedFare;
  final String? departureDate;
  final String? departureTime;
  final List<int> seatNumbers;

  /// Booked without unit: vehicle and seat are assigned when a driver
  /// takes the route.
  final bool pendingUnit;

  factory CreatedBooking.fromJson(Map<String, dynamic> json) {
    return CreatedBooking(
      bookingId: (json['bookingId'] ?? json['id']) as String,
      status: json['status'] as String? ?? 'PENDING_PAYMENT',
      lockedFare: parseAmount(json['lockedFare']) ?? 0,
      departureDate: json['departureDate'] as String?,
      departureTime: json['departureTime'] as String?,
      seatNumbers: ((json['seatNumbers'] as List<dynamic>?) ?? const [])
          .map((e) => (e as num).toInt())
          .toList(),
      pendingUnit: json['pendingUnit'] as bool? ?? false,
    );
  }
}
