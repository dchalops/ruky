import 'package:dio/dio.dart';

import '../../domain/entities/dispatch_quote.dart';
import '../../domain/entities/dispatch_request.dart';

/// REST client for dispatch-service (via Kong `/api/v1/dispatch`).
/// Bodies and responses are snake_case.
class DispatchRemoteDatasource {
  const DispatchRemoteDatasource(this._dio);

  final Dio _dio;

  static const _basePath = '/api/v1/dispatch';

  Future<DispatchQuote> getQuote({
    required double originLat,
    required double originLng,
    required double destLat,
    required double destLng,
    String? categoryId,
    DateTime? scheduledAt,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '$_basePath/quote',
      data: {
        // Scheduled ride: priced for the pickup time; no online driver needed.
        if (scheduledAt != null)
          'scheduled_at': scheduledAt.toUtc().toIso8601String(),
        'origin_lat': originLat,
        'origin_lng': originLng,
        'dest_lat': destLat,
        'dest_lng': destLng,
        if (categoryId != null) 'category_id': categoryId,
      },
    );
    return DispatchQuote.fromJson(response.data!);
  }

  /// Returns `{request_id, status: SEARCHING, created_at}`.
  Future<DispatchRequest> createRequest({
    required String quoteId,
    required String originAddress,
    required String destAddress,
    required String idempotencyKey,
    String? paymentMethodId,
    DateTime? scheduledAt,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '$_basePath/request',
      data: {
        // Scheduled ride: dispatch searches a driver shortly before this time.
        if (scheduledAt != null)
          'scheduled_at': scheduledAt.toUtc().toIso8601String(),
        'quote_id': quoteId,
        'origin_address': originAddress,
        'dest_address': destAddress,
        if (paymentMethodId != null) 'payment_method_id': paymentMethodId,
      },
      options: Options(
        headers: {'Idempotency-Key': idempotencyKey},
      ),
    );
    return DispatchRequest.fromJson(response.data!);
  }

  /// `GET /dispatch/requests/me?status=A,B&limit=` → the passenger's rides,
  /// newest first.
  Future<List<DispatchRequest>> listMyRequests({
    String? status,
    int limit = 20,
  }) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '$_basePath/requests/me',
      queryParameters: {
        if (status != null) 'status': status,
        'limit': limit,
      },
    );
    final items = (response.data?['items'] as List<dynamic>?) ?? const [];
    return items
        .whereType<Map<String, dynamic>>()
        .map(DispatchRequest.fromJson)
        .toList();
  }

  Future<DispatchRequest> getRequest(String requestId) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '$_basePath/request/$requestId',
    );
    return DispatchRequest.fromJson(response.data!);
  }

  Future<CancelResult> cancelRequest(String requestId, {String? reason}) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '$_basePath/request/$requestId/cancel',
      data: {
        if (reason != null) 'reason': reason,
      },
    );
    return CancelResult.fromJson(response.data ?? const {});
  }

  Future<DestinationChange> changeDestination(
    String requestId, {
    required double newDestLat,
    required double newDestLng,
    required String newDestAddress,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '$_basePath/request/$requestId/change-destination',
      data: {
        'new_dest_lat': newDestLat,
        'new_dest_lng': newDestLng,
        'new_dest_address': newDestAddress,
      },
    );
    return DestinationChange.fromJson(response.data!);
  }

  Future<void> confirmDestinationChange(
    String requestId, {
    required String changeId,
  }) async {
    await _dio.post<void>(
      '$_basePath/request/$requestId/change-destination/confirm',
      data: {'change_id': changeId},
    );
  }
}
