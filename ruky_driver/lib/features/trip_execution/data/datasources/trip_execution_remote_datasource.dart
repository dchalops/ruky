import 'package:dio/dio.dart';

import '../../../../core/network/api_exceptions.dart';

import '../../domain/entities/trip_instance.dart';

/// booking-service trip execution endpoints (via Kong `/api/v1/trips`).
class TripExecutionRemoteDatasource {
  TripExecutionRemoteDatasource(this._dio);

  final Dio _dio;

  Future<TripInstance> getTripInstance(String tripInstanceId) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/trips/$tripInstanceId',
    );
    return TripInstance.fromJson(response.data!);
  }

  /// Starts the trip (an OPEN trip is locked first when within the start
  /// window) and returns the refreshed driver view.
  Future<TripInstance> startTrip(String tripInstanceId) async {
    await _dio.post<void>('/api/v1/trips/$tripInstanceId/start');
    return getTripInstance(tripInstanceId);
  }

  Future<void> completeTrip(String tripInstanceId) async {
    await _dio.post<void>('/api/v1/trips/$tripInstanceId/complete');
  }

  Future<void> boardPassenger(
    String tripInstanceId,
    String bookingId,
  ) async {
    await _dio.post<void>(
      '/api/v1/trips/$tripInstanceId/passengers/$bookingId/board',
    );
  }

  Future<void> markNoShow(
    String tripInstanceId,
    String bookingId,
  ) async {
    await _dio.post<void>(
      '/api/v1/trips/$tripInstanceId/passengers/$bookingId/no-show',
    );
  }

  /// Passengers boarding at the stop move to DRIVER_ARRIVED (no-show timer).
  Future<void> arriveAtStop(
    String tripInstanceId,
    String stopId,
  ) async {
    await _dio.post<void>(
      '/api/v1/trips/$tripInstanceId/stops/$stopId/arrive',
    );
  }

  /// Fails with 409 PASSENGERS_PENDING_AT_STOP while a passenger of the stop
  /// is neither boarded nor marked no-show.
  Future<void> departStop(
    String tripInstanceId,
    String stopId,
  ) async {
    await _dio.post<void>(
      '/api/v1/trips/$tripInstanceId/stops/$stopId/depart',
    );
  }
}

/// Human readable message from a booking-service RFC 7807 error.
String tripErrorMessage(Object error) => apiErrorMessage(error);
