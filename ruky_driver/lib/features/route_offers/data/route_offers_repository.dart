import 'package:dio/dio.dart';

import '../domain/route_offer.dart';
import '../presentation/schedule_change.dart';

/// booking-service driver applications:
/// - `GET  /api/v1/drivers/me/route-offers?date=` → schedules of the day
/// - `POST /api/v1/drivers/me/route-applications` → take a schedule
/// - `DELETE /api/v1/drivers/me/route-applications/:tripId` → withdraw
class RouteOffersRepository {
  const RouteOffersRepository(this._dio);

  final Dio _dio;

  Future<List<RouteOffer>> offers(String date) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/drivers/me/route-offers',
      queryParameters: {'date': date},
    );
    final list = (response.data?['data'] as List<dynamic>?) ?? const [];
    return list
        .whereType<Map<String, dynamic>>()
        .map(RouteOffer.fromJson)
        .toList();
  }

  Future<ApplyOutcome> apply(RouteOffer offer) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/drivers/me/route-applications',
      data: {
        'routeId': offer.routeId,
        'scheduleId': offer.scheduleId,
        'date': offer.date,
      },
    );
    return ApplyOutcome.fromJson(response.data ?? const {});
  }

  /// Answer for a trip below the minimum: run it anyway (accept) or cancel.
  Future<void> decide(String tripInstanceId, {required bool accept}) async {
    await _dio.post<void>(
      '/api/v1/drivers/me/route-applications/$tripInstanceId/decision',
      data: {'accept': accept},
    );
  }

  /// Ask the administration to move the unit to another schedule (with a
  /// reason). It is applied only when approved in the panel.
  Future<void> requestScheduleChange(
    String tripInstanceId, {
    required String scheduleId,
    required String date,
    required String reason,
  }) async {
    await _dio.post<void>(
      '/api/v1/drivers/me/route-applications/$tripInstanceId/schedule-change',
      data: {'scheduleId': scheduleId, 'date': date, 'reason': reason},
    );
  }

  Future<List<ScheduleChange>> myScheduleChanges() async {
    final response = await _dio
        .get<Map<String, dynamic>>('/api/v1/drivers/me/schedule-changes');
    final list = (response.data?['data'] as List<dynamic>?) ?? const [];
    return list
        .whereType<Map<String, dynamic>>()
        .map(ScheduleChange.fromJson)
        .toList();
  }

  Future<void> withdraw(String tripInstanceId) async {
    await _dio.delete<void>(
      '/api/v1/drivers/me/route-applications/$tripInstanceId',
    );
  }
}

/// Human readable message of an RFC 7807 error.
String routeOffersErrorMessage(Object error) {
  if (error is DioException) {
    final data = error.response?.data;
    if (data is Map && data['detail'] is String)
      return data['detail'] as String;
    if (error.type == DioExceptionType.connectionError ||
        error.type == DioExceptionType.connectionTimeout) {
      return 'Sin conexión. Intenta nuevamente.';
    }
  }
  return 'Ocurrió un error. Intenta nuevamente.';
}
