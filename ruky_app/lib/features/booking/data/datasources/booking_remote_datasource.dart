import 'package:dio/dio.dart';

/// Remote calls of the shared-route booking flow.
///
/// - booking-service: `/api/v1/bookings*`
/// - catalog-service (public): route name, stops and schedule availability
/// - pricing-service: shared fare quote (required by `POST /bookings`)
/// - payment-service: the passenger's payment methods
class BookingRemoteDatasource {
  const BookingRemoteDatasource(this._dio);

  final Dio _dio;

  // ── catalog-service ──

  Future<Map<String, dynamic>> getRoute(String routeId) async {
    final response =
        await _dio.get<Map<String, dynamic>>('/api/v1/routes/$routeId');
    return response.data!;
  }

  /// Stops ordered by `sequence`.
  Future<List<Map<String, dynamic>>> getRouteStops(String routeId) async {
    final response = await _dio.get<dynamic>('/api/v1/routes/$routeId/stops');
    return _asList(response.data);
  }

  /// Schedules operating on [date] (yyyy-MM-dd):
  /// `[{scheduleId, departureTime, arrivalTime, capacity}]`.
  Future<List<Map<String, dynamic>>> getAvailability({
    required String routeId,
    required String date,
  }) async {
    final response = await _dio.get<dynamic>(
      '/api/v1/routes/$routeId/availability',
      queryParameters: {'date': date},
    );
    return _asList(response.data);
  }

  // ── pricing-service ──

  /// `POST /api/v1/pricing/shared/quote` → FareQuote
  /// `{id, totalFare, farePerSeat, currency, expiresAt, ...}`.
  Future<Map<String, dynamic>> getSharedQuote({
    required String routeId,
    required String scheduleId,
    required String date,
    required String pickupStopId,
    required String dropoffStopId,
    required int seats,
    required String idempotencyKey,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/pricing/shared/quote',
      data: {
        'routeId': routeId,
        'scheduleId': scheduleId,
        'date': date,
        'pickupStopId': pickupStopId,
        'dropoffStopId': dropoffStopId,
        'seats': seats,
        'expectedPassengers': seats,
      },
      options: Options(headers: {'Idempotency-Key': idempotencyKey}),
    );
    return response.data!;
  }

  // ── payment-service ──

  Future<List<Map<String, dynamic>>> getPaymentMethods() async {
    final response = await _dio.get<dynamic>('/api/v1/payments/methods');
    return _asList(response.data);
  }

  // ── booking-service ──

  /// `GET /api/v1/bookings/seat-map` returns tripInstanceId, capacity,
  /// occupiedSeats, availableSeats and unit (status, vehicle, driver).
  Future<Map<String, dynamic>> getSeatMap({
    required String routeId,
    required String scheduleId,
    required String date,
    String? pickupStopId,
  }) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/bookings/seat-map',
      queryParameters: {
        'routeId': routeId,
        'scheduleId': scheduleId,
        'date': date,
        // Units already on their way are offered if they have not passed it.
        if (pickupStopId != null) 'pickupStopId': pickupStopId,
      },
    );
    return response.data!;
  }

  /// `POST /api/v1/bookings` → BookingResult
  /// `{bookingId, tripInstanceId, status, lockedFare, currency, departureDate, departureTime}`.
  Future<Map<String, dynamic>> createBooking({
    required String routeId,
    required String scheduleId,
    required String date,
    required int seats,
    required String pickupStopId,
    required String dropoffStopId,
    required String fareQuoteId,
    required String paymentMethodId,
    required String idempotencyKey,
    List<int> seatNumbers = const [],
    String? tripInstanceId,
    String? passengerNotes,
    String? transferReference,
    String? transferReceiptId,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/bookings',
      data: {
        'routeId': routeId,
        'scheduleId': scheduleId,
        'date': date,
        'seats': seats,
        if (seatNumbers.isNotEmpty) 'seatNumbers': seatNumbers,
        if (tripInstanceId != null) 'tripInstanceId': tripInstanceId,
        'pickupStopId': pickupStopId,
        'dropoffStopId': dropoffStopId,
        'fareQuoteId': fareQuoteId,
        'paymentMethodId': paymentMethodId,
        if (passengerNotes != null && passengerNotes.isNotEmpty)
          'passengerNotes': passengerNotes,
        if (transferReference != null && transferReference.isNotEmpty)
          'transferReference': transferReference,
        if (transferReceiptId != null) 'transferReceiptId': transferReceiptId,
      },
      options: Options(headers: {'Idempotency-Key': idempotencyKey}),
    );
    return response.data!;
  }

  /// `POST /api/v1/payments/transfer-receipts` (multipart, field `file`:
  /// JPG/PNG/WEBP/PDF ≤ 5 MB) → `{receiptId, mimeType, sizeBytes}`.
  Future<String> uploadTransferReceipt(String path, String filename) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/payments/transfer-receipts',
      data: FormData.fromMap({
        'file': await MultipartFile.fromFile(path, filename: filename),
      }),
    );
    return response.data!['receiptId'] as String;
  }

  Future<Map<String, dynamic>> getBooking(String id) async {
    final response =
        await _dio.get<Map<String, dynamic>>('/api/v1/bookings/$id');
    return response.data!;
  }

  /// `GET /api/v1/bookings/me` →
  /// `{data: [BookingView], total, page, limit, totalPages}`.
  Future<Map<String, dynamic>> getMyBookings({
    int page = 1,
    int limit = 20,
    List<String>? statuses,
    String? dateFrom,
    String? dateTo,
  }) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/bookings/me',
      queryParameters: {
        'page': page,
        'limit': limit,
        if (statuses != null && statuses.isNotEmpty)
          'status': statuses.join(','),
        if (dateFrom != null) 'dateFrom': dateFrom,
        if (dateTo != null) 'dateTo': dateTo,
      },
    );
    return response.data!;
  }

  /// `POST /api/v1/bookings/:id/cancel` with a required reason →
  /// `{bookingId, status, policy, refundAmount, feeCharged, currency, message}`.
  Future<Map<String, dynamic>> cancelBooking(String id, String reason) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/bookings/$id/cancel',
      data: {'reason': reason},
    );
    return response.data ?? const {};
  }

  static List<Map<String, dynamic>> _asList(dynamic body) {
    final list = body is Map<String, dynamic>
        ? (body['data'] as List<dynamic>? ?? const [])
        : (body as List<dynamic>? ?? const []);
    return list.cast<Map<String, dynamic>>();
  }
}

/// Human readable message from an RFC 7807 error (booking/pricing services).
String bookingErrorMessage(Object error) {
  if (error is DioException) {
    final data = error.response?.data;
    if (data is Map && data['detail'] is String) {
      return data['detail'] as String;
    }
    if (data is Map && data['message'] is String) {
      return data['message'] as String;
    }
    if (error.type == DioExceptionType.connectionError ||
        error.type == DioExceptionType.connectionTimeout) {
      return 'Sin conexión. Intenta nuevamente.';
    }
  }
  return 'Ocurrió un error. Intenta nuevamente.';
}

/// RFC 7807 `type` of a failed request, if any (e.g. FARE_EXPIRED).
String? bookingErrorType(Object error) {
  if (error is DioException) {
    final data = error.response?.data;
    if (data is Map && data['type'] is String) return data['type'] as String;
  }
  return null;
}
