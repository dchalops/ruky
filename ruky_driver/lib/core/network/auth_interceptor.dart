import 'dart:async';

import 'package:dio/dio.dart';

import '../storage/secure_storage.dart';

/// Adds the access token and transparently renews it on 401.
///
/// Concurrent 401s share a single refresh (single-flight); a request sent
/// with an old token is retried with the token another request already
/// renewed; refresh and retry go through a plain client (no interceptors, no
/// queue deadlocks). Tokens are only cleared when auth-service rejects the
/// refresh token, never on a network error.
class AuthInterceptor extends Interceptor {
  AuthInterceptor(this._tokenStorage);

  final TokenStorage _tokenStorage;

  /// In-flight refresh shared by concurrent 401s (null when idle).
  Future<String?>? _refreshing;

  static const _retriedKey = 'auth_retried';

  @override
  Future<void> onRequest(
    RequestOptions options,
    RequestInterceptorHandler handler,
  ) async {
    final token = await _tokenStorage.getAccessToken();
    if (token != null) {
      options.headers['Authorization'] = 'Bearer $token';
    }
    handler.next(options);
  }

  @override
  Future<void> onError(
      DioException err, ErrorInterceptorHandler handler) async {
    final request = err.requestOptions;
    if (err.response?.statusCode != 401 ||
        request.extra[_retriedKey] == true ||
        request.path.contains('/api/v1/auth/')) {
      return handler.next(err);
    }

    final sent = request.headers['Authorization'] as String?;
    final current = await _tokenStorage.getAccessToken();
    String? token;
    if (current != null && sent != 'Bearer $current') {
      token = current; // renewed meanwhile by a parallel request
    } else {
      final inFlight = _refreshing ??= _refresh(request.baseUrl);
      token = await inFlight;
      if (identical(_refreshing, inFlight)) _refreshing = null;
    }
    if (token == null) return handler.next(err);

    request.headers['Authorization'] = 'Bearer $token';
    request.extra[_retriedKey] = true;
    try {
      return handler.resolve(
        await Dio(BaseOptions(baseUrl: request.baseUrl))
            .fetch<dynamic>(request),
      );
    } on DioException catch (e) {
      return handler.next(e);
    }
  }

  /// Renews the tokens; returns the new access token or null.
  Future<String?> _refresh(String baseUrl) async {
    final refreshToken = await _tokenStorage.getRefreshToken();
    if (refreshToken == null) {
      await _tokenStorage.clearTokens();
      return null;
    }
    try {
      final response =
          await Dio(BaseOptions(baseUrl: baseUrl)).post<Map<String, dynamic>>(
        '/api/v1/auth/refresh',
        data: {'refreshToken': refreshToken},
      );
      // auth-service answers snake_case (access_token/refresh_token); accept both.
      final body = response.data;
      final newAccess =
          (body?['access_token'] ?? body?['accessToken']) as String?;
      final newRefresh =
          (body?['refresh_token'] ?? body?['refreshToken']) as String?;
      if (newAccess == null || newRefresh == null) {
        await _tokenStorage.clearTokens();
        return null;
      }
      await _tokenStorage.saveTokens(
        accessToken: newAccess,
        refreshToken: newRefresh,
      );
      return newAccess;
    } on DioException catch (e) {
      final status = e.response?.statusCode;
      // Rejected refresh token → session over. Network errors keep it.
      if (status == 400 || status == 401 || status == 403) {
        await _tokenStorage.clearTokens();
      }
      return null;
    }
  }
}
