import 'package:dio/dio.dart';

import 'api_exception.dart';

class ErrorInterceptor extends Interceptor {
  @override
  void onError(DioException err, ErrorInterceptorHandler handler) {
    final exception = _mapException(err);
    handler.reject(
      DioException(
        requestOptions: err.requestOptions,
        response: err.response,
        type: err.type,
        error: exception,
      ),
    );
  }

  AppException _mapException(DioException err) {
    if (err.type == DioExceptionType.connectionTimeout ||
        err.type == DioExceptionType.receiveTimeout ||
        err.type == DioExceptionType.sendTimeout ||
        err.type == DioExceptionType.connectionError) {
      return const NetworkException();
    }

    final statusCode = err.response?.statusCode;
    final body = err.response?.data;
    final detail = body is Map ? (body['detail'] ?? body['message']) : null;
    final message = detail?.toString() ?? '';

    return switch (statusCode) {
      401 => UnauthorizedException(message.isNotEmpty ? message : 'No autorizado'),
      403 => ForbiddenException(message.isNotEmpty ? message : 'Acceso denegado'),
      404 => NotFoundException(
          message.isNotEmpty ? message : 'Recurso no encontrado'),
      409 => ConflictException(message.isNotEmpty ? message : 'Conflicto'),
      422 => ValidationException(
          message.isNotEmpty ? message : 'Datos inválidos'),
      429 => const RateLimitException(),
      _ when statusCode != null && statusCode >= 500 =>
        ServerException(message.isNotEmpty ? message : 'Error del servidor'),
      _ => UnknownException(message.isNotEmpty ? message : 'Error inesperado'),
    };
  }
}
