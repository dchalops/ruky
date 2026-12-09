import 'package:dio/dio.dart';

import '../../domain/entities/driver_status.dart';
import '../../domain/entities/next_trip.dart';

class HomeDriverRemoteDatasource {
  HomeDriverRemoteDatasource(this._dio);

  final Dio _dio;

  Future<DriverOnlineStatus> getStatus() async {
    final response = await _dio.get('/api/v1/drivers/me/status');
    return DriverOnlineStatus.fromJson(response.data as Map<String, dynamic>);
  }

  Future<void> goOnline() async {
    await _dio.post('/api/v1/drivers/me/online');
  }

  Future<void> goOffline() async {
    await _dio.post('/api/v1/drivers/me/offline');
  }

  /// booking-service: current (IN_PROGRESS/LOCKED) or next assigned trip.
  /// 404 NO_UPCOMING_TRIP -> null.
  Future<NextTrip?> getNextTrip() async {
    try {
      final response = await _dio.get('/api/v1/drivers/me/next-trip');
      return NextTrip.fromJson(response.data as Map<String, dynamic>);
    } on DioException catch (e) {
      if (e.response?.statusCode == 404) return null;
      rethrow;
    }
  }

  Future<List<ScheduleTrip>> getSchedule({
    required String from,
    required String to,
  }) async {
    final response = await _dio.get(
      '/api/v1/drivers/me/schedule',
      queryParameters: {'from': from, 'to': to},
    );
    // booking-service answers {data: [...], from, to}; accept a bare list too.
    final body = response.data;
    final list = body is Map<String, dynamic>
        ? body['data'] as List<dynamic>? ?? const []
        : body as List<dynamic>;
    return list
        .map((t) => ScheduleTrip.fromJson(t as Map<String, dynamic>))
        .toList();
  }
}
