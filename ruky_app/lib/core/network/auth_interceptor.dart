import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../constants/app_constants.dart';

/// Adds the access token and transparently renews it on 401.
///
/// Several screens fire requests in parallel; when the access token expires
/// all of them get 401 at once. A single refresh is shared by every failed
/// request (single-flight), a request that was sent with an old token is just
/// retried with the token another request already renewed, and the refresh and
/// retry go through a plain client (no interceptors, so no queue deadlocks).
/// Tokens are only cleared when auth-service rejects the refresh token, never
/// on a network error.
class AuthInterceptor extends Interceptor {
  AuthInterceptor({
    required FlutterSecureStorage secureStorage,
    required Dio dio,
  })  : _secureStorage = secureStorage,
        _dio = dio;

  final FlutterSecureStorage _secureStorage;
  final Dio _dio;

  /// In-flight refresh shared by concurrent 401s (null when idle).
  Future<String?>? _refreshing;

  static const _retriedKey = 'auth_retried';

  @override
  Future<void> onRequest(
    RequestOptions options,
    RequestInterceptorHandler handler,
  ) async {
    final token = await _secureStorage.read(key: AppConstants.accessTokenKey);
    if (token != null) {
      options.headers['Authorization'] = 'Bearer $token';
    }
    handler.next(options);
  }

  @override
  Future<void> onError(
    DioException err,
    ErrorInterceptorHandler handler,
  ) async {
    final request = err.requestOptions;
    if (err.response?.statusCode != 401 ||
        request.extra[_retriedKey] == true ||
        request.path.contains('/api/v1/auth/')) {
      handler.next(err);
      return;
    }

    // Already renewed by a parallel request? Then just retry with it.
    final sent = request.headers['Authorization'] as String?;
    final current = await _secureStorage.read(key: AppConstants.accessTokenKey);
    String? token;
    if (current != null && sent != 'Bearer $current') {
      token = current;
    } else {
      final inFlight = _refreshing ??= _refresh(request.baseUrl);
      token = await inFlight;
      if (identical(_refreshing, inFlight)) _refreshing = null;
    }
    if (token == null) {
      handler.next(err);
      return;
    }

    request.headers['Authorization'] = 'Bearer $token';
    request.extra[_retriedKey] = true;
    try {
      handler.resolve(await _plainClient(request.baseUrl).fetch<dynamic>(request));
    } on DioException catch (e) {
      handler.next(e);
    }
  }

  /// Renews the tokens; returns the new access token or null.
  Future<String?> _refresh(String baseUrl) async {
    final refreshToken =
        await _secureStorage.read(key: AppConstants.refreshTokenKey);
    if (refreshToken == null) {
      await _logout();
      return null;
    }
    try {
      final response = await _plainClient(baseUrl).post<Map<String, dynamic>>(
        '/api/v1/auth/refresh',
        data: {'refreshToken': refreshToken},
      );
      // auth-service answers snake_case (access_token/refresh_token); accept both.
      final body = response.data;
      final newAccess =
          (body?['access_token'] ?? body?['accessToken']) as String?;
      final newRefresh =
          (body?['refresh_token'] ?? body?['refreshToken']) as String?;
      if (newAccess == null) {
        await _logout();
        return null;
      }
      await _secureStorage.write(
        key: AppConstants.accessTokenKey,
        value: newAccess,
      );
      if (newRefresh != null) {
        await _secureStorage.write(
          key: AppConstants.refreshTokenKey,
          value: newRefresh,
        );
      }
      return newAccess;
    } on DioException catch (e) {
      final status = e.response?.statusCode;
      // Rejected refresh token → session over. Network errors keep it.
      if (status == 400 || status == 401 || status == 403) await _logout();
      return null;
    }
  }

  Dio _plainClient(String baseUrl) => Dio(
        BaseOptions(
          baseUrl: baseUrl.isNotEmpty ? baseUrl : _dio.options.baseUrl,
          connectTimeout: _dio.options.connectTimeout,
          receiveTimeout: _dio.options.receiveTimeout,
          sendTimeout: _dio.options.sendTimeout,
        ),
      );

  Future<void> _logout() async {
    await _secureStorage.delete(key: AppConstants.accessTokenKey);
    await _secureStorage.delete(key: AppConstants.refreshTokenKey);
  }
}
