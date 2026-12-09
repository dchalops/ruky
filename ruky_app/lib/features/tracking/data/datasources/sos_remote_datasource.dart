import 'package:dio/dio.dart';

/// Sends SOS alerts to booking-service (`POST /api/v1/bookings/:id/sos`).
/// The backend publishes `booking.sos_triggered` and notification-service
/// alerts the operations team (SMS + email).
class SosRemoteDatasource {
  const SosRemoteDatasource(this._dio);

  final Dio _dio;

  Future<Map<String, dynamic>> triggerSos({
    required String bookingId,
    double? lat,
    double? lng,
    String? message,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/bookings/$bookingId/sos',
      data: {
        if (lat != null) 'lat': lat,
        if (lng != null) 'lng': lng,
        if (message != null && message.isNotEmpty) 'message': message,
      },
    );
    return response.data ?? const {};
  }
}
