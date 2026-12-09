import 'package:dio/dio.dart';

/// Passenger trip history (booking-service) + invoice (payment-service).
class TripRemoteDatasource {
  const TripRemoteDatasource(this._dio);

  final Dio _dio;

  /// `GET /api/v1/bookings/me?page&limit[&status][&dateFrom][&dateTo]` →
  /// `{data: [BookingView], total, page, limit, totalPages}`.
  Future<Map<String, dynamic>> getTrips({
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

  /// `GET /api/v1/bookings/:id` → BookingView.
  Future<Map<String, dynamic>> getTripDetail(String bookingId) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/bookings/$bookingId',
    );
    return response.data!;
  }

  /// `POST /api/v1/bookings/:id/cancel` `{reason}` (required by the backend).
  Future<Map<String, dynamic>> cancelBooking(
    String bookingId,
    String reason,
  ) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/bookings/$bookingId/cancel',
      data: {'reason': reason},
    );
    return response.data ?? const {};
  }

  Future<String> getInvoiceUrl(String paymentId) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/payments/$paymentId/invoice',
    );
    return response.data!['url'] as String;
  }
}
