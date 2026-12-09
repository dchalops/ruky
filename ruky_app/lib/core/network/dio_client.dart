import 'package:dio/dio.dart';
import 'package:dio_smart_retry/dio_smart_retry.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:logger/logger.dart';

import '../config/env.dart';
import 'auth_interceptor.dart';
import 'error_interceptor.dart';

Dio createDioClient(FlutterSecureStorage secureStorage) {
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

  // Auth interceptor (QueuedInterceptor for mutex refresh)
  dio.interceptors.add(
    AuthInterceptor(secureStorage: secureStorage, dio: dio),
  );

  // Retry interceptor
  dio.interceptors.add(
    RetryInterceptor(
      dio: dio,
      retries: 2,
      retryDelays: const [
        Duration(seconds: 1),
        Duration(seconds: 2),
      ],
      retryEvaluator: (error, attempt) {
        final code = error.response?.statusCode;
        return error.type == DioExceptionType.connectionTimeout ||
            error.type == DioExceptionType.receiveTimeout ||
            (code != null && code >= 500);
      },
    ),
  );

  // Error mapping interceptor
  dio.interceptors.add(ErrorInterceptor());

  // Debug logging in dev
  if (Env.flavor == Flavor.dev) {
    dio.interceptors.add(
      LogInterceptor(
        requestBody: true,
        responseBody: true,
        logPrint: (o) => Logger().d(o),
      ),
    );
  }

  return dio;
}
