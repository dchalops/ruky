import 'package:dio/dio.dart';

import '../../domain/entities/dispatch_offer.dart';
import '../../domain/entities/private_trip.dart';
import '../../domain/entities/scheduled_ride.dart';

/// Driver-side client for dispatch-service (role DRIVER).
///
/// Trip actions return the updated trip (`RequestDetailResponse`); only the
/// assigned driver may call them (403 `NOT_ASSIGNED_DRIVER` otherwise).
class DispatchDriverDatasource {
  DispatchDriverDatasource(this._dio);

  final Dio _dio;

  static const _basePath = '/api/v1/dispatch';

  /// Accept or reject a dispatch offer. Accepting assigns the trip to this
  /// driver immediately (409 `REQUEST_NOT_AVAILABLE` / 410 `OFFER_EXPIRED`
  /// when it is too late).
  Future<void> respondToOffer(
    String offerId, {
    required bool accepted,
  }) async {
    await _dio.post<dynamic>(
      '$_basePath/offers/$offerId/respond',
      data: {'accepted': accepted},
    );
  }

  /// Pending on-demand offers for this driver (polled while online).
  Future<List<DispatchOffer>> myOffers() async {
    final response =
        await _dio.get<Map<String, dynamic>>('$_basePath/offers/me');
    return _items(response.data).map(DispatchOffer.fromJson).toList();
  }

  /// Scheduled rides nobody took yet.
  Future<List<ScheduledRide>> availableScheduled() async {
    final response =
        await _dio.get<Map<String, dynamic>>('$_basePath/scheduled/available');
    return _items(response.data).map(ScheduledRide.fromJson).toList();
  }

  /// Scheduled rides this driver took.
  Future<List<ScheduledRide>> myScheduled() async {
    final response =
        await _dio.get<Map<String, dynamic>>('$_basePath/scheduled/me');
    return _items(response.data).map(ScheduledRide.fromJson).toList();
  }

  /// Take a scheduled ride (assigned to this driver at pickup time).
  Future<void> reserve(String requestId) async {
    await _dio.post<dynamic>('$_basePath/scheduled/$requestId/reserve');
  }

  /// Give a taken scheduled ride back.
  Future<void> release(String requestId) async {
    await _dio.delete<dynamic>('$_basePath/scheduled/$requestId/reserve');
  }

  /// The private ride under way, if any.
  Future<ScheduledRide?> activeTrip() async {
    final response =
        await _dio.get<Map<String, dynamic>>('$_basePath/trips/active');
    final trip = response.data?['trip'];
    return trip is Map<String, dynamic> ? ScheduledRide.fromJson(trip) : null;
  }

  static List<Map<String, dynamic>> _items(Map<String, dynamic>? data) =>
      ((data?['items'] as List<dynamic>?) ?? const [])
          .whereType<Map<String, dynamic>>()
          .toList();

  /// Fetch the current state of a private trip.
  Future<PrivateTrip> getTrip(String requestId) async {
    final response = await _dio.get<dynamic>('$_basePath/trips/$requestId');
    return _parse(response);
  }

  /// ASSIGNED -> DRIVER_ARRIVED.
  Future<PrivateTrip> arriveAtPickup(String requestId) async {
    final response =
        await _dio.post<dynamic>('$_basePath/trips/$requestId/arrive');
    return _parse(response);
  }

  /// DRIVER_ARRIVED -> ON_TRIP (passenger boarded).
  Future<PrivateTrip> startTrip(String requestId) async {
    final response =
        await _dio.post<dynamic>('$_basePath/trips/$requestId/start');
    return _parse(response);
  }

  /// ON_TRIP -> COMPLETED. The returned trip carries the final (upfront) fare.
  Future<PrivateTrip> completeTrip(String requestId) async {
    final response =
        await _dio.post<dynamic>('$_basePath/trips/$requestId/complete');
    return _parse(response);
  }

  /// Driver-side cancellation:
  /// - ASSIGNED: the driver backs out; the request goes back to SEARCHING.
  /// - DRIVER_ARRIVED: passenger no-show, only after the wait window
  ///   (422 `NO_SHOW_WAIT_NOT_MET` before that).
  Future<PrivateTrip> cancelTrip(String requestId,
      {required String reason}) async {
    final response = await _dio.post<dynamic>(
      '$_basePath/trips/$requestId/cancel',
      data: {'reason': reason},
    );
    return _parse(response);
  }

  PrivateTrip _parse(Response<dynamic> response) =>
      PrivateTrip.fromJson(Map<String, dynamic>.from(response.data as Map));
}
