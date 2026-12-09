import 'package:dio/dio.dart';

class NotificationRemoteDatasource {
  const NotificationRemoteDatasource(this._dio);

  final Dio _dio;

  /// Returns `{data: [...], nextCursor, hasMore, total, unreadCount}`.
  Future<Map<String, dynamic>> getNotifications({
    int limit = 20,
    String? cursor,
    bool? unreadOnly,
  }) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/notifications/me',
      queryParameters: {
        'limit': limit,
        if (cursor != null) 'cursor': cursor,
        if (unreadOnly == true) 'unreadOnly': 'true',
      },
    );
    return response.data!;
  }

  Future<void> markAsRead(String id) async {
    await _dio.patch<void>('/api/v1/notifications/$id/read');
  }

  Future<void> markAllAsRead() async {
    await _dio.patch<void>('/api/v1/notifications/me/read-all');
  }

  Future<int> getUnreadCount() async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/notifications/me/unread-count',
    );
    return (response.data!['count'] as num).toInt();
  }

  Future<List<Map<String, dynamic>>> getPreferences() async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/notifications/me/preferences',
    );
    return (response.data!['data'] as List<dynamic>)
        .cast<Map<String, dynamic>>();
  }

  Future<void> updatePreference({
    required String category,
    required String channel,
    required bool enabled,
  }) async {
    await _dio.patch<void>(
      '/api/v1/notifications/me/preferences',
      data: {
        'category': category,
        'channel': channel,
        'enabled': enabled,
      },
    );
  }
}
