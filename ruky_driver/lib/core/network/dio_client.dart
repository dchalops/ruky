import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';

import '../config/env.dart';
import '../storage/secure_storage.dart';
import 'api_exceptions.dart';
import 'auth_interceptor.dart';

Dio createDioClient(TokenStorage tokenStorage) {
  final dio = Dio(
    BaseOptions(
      baseUrl: Env.apiBaseUrl,
      connectTimeout: const Duration(seconds: 10),
      receiveTimeout: const Duration(seconds: 15),
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
    ),
  );

  // The server address can change at runtime (hidden setting on the login
  // screen): every request, and the token refresh that reuses its baseUrl,
  // goes to the current one.
  dio.interceptors.add(
    InterceptorsWrapper(
      onRequest: (options, handler) {
        options.baseUrl = Env.apiBaseUrl;
        handler.next(options);
      },
    ),
  );

  dio.interceptors.addAll([
    AuthInterceptor(tokenStorage),
    _ErrorInterceptor(),
    if (kDebugMode) LogInterceptor(requestBody: true, responseBody: true),
  ]);

  return dio;
}

/// Attaches an [AppException] (with the server's RFC 7807 `detail` when
/// there is one) to the DioException, keeping the response: callers read the
/// message with [apiErrorMessage]. Throwing here used to drop the response,
/// so every screen showed a generic error.
class _ErrorInterceptor extends Interceptor {
  @override
  void onError(DioException err, ErrorInterceptorHandler handler) {
    handler.next(err.copyWith(error: appExceptionFrom(err)));
  }
}
