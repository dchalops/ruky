import 'package:dio/dio.dart';

sealed class AppException implements Exception {
  const AppException(this.message);
  final String message;

  @override
  String toString() => message;
}

class ForbiddenException extends AppException {
  const ForbiddenException(
      [super.message = 'No tienes permiso para esta acción']);
}

/// The server's message of an error response (RFC 7807 `detail`, or
/// `message`), if any.
String? serverDetail(DioException err) {
  final data = err.response?.data;
  if (data is Map) {
    for (final key in const ['detail', 'message']) {
      final v = data[key];
      if (v is String && v.trim().isNotEmpty) return v;
      if (v is List && v.isNotEmpty) return v.join('\n');
    }
  }
  return null;
}

/// Maps a Dio error to an [AppException] carrying a message for the user.
AppException appExceptionFrom(DioException err) {
  switch (err.type) {
    case DioExceptionType.connectionTimeout:
    case DioExceptionType.sendTimeout:
    case DioExceptionType.receiveTimeout:
    case DioExceptionType.connectionError:
      return const NetworkException();
    default:
      break;
  }
  final detail = serverDetail(err);
  final status = err.response?.statusCode;
  return switch (status) {
    401 => UnauthorizedException(detail ?? 'Sesión expirada'),
    403 => ForbiddenException(detail ?? 'No tienes permiso para esta acción'),
    404 => NotFoundException(detail ?? 'Recurso no encontrado'),
    409 => ConflictException(detail ?? 'Conflicto de datos'),
    400 || 422 => ValidationException(detail ?? 'Datos inválidos'),
    _ => ServerException(detail ?? 'Ocurrió un error. Intenta nuevamente.'),
  };
}

/// User-facing message of any error thrown by an API call.
String apiErrorMessage(Object error) {
  if (error is AppException) return error.message;
  if (error is DioException) {
    final inner = error.error;
    if (inner is AppException) return inner.message;
    return appExceptionFrom(error).message;
  }
  return 'Ocurrió un error. Intenta nuevamente.';
}

class NetworkException extends AppException {
  const NetworkException([super.message = 'Sin conexión. Intenta nuevamente.']);
}

class UnauthorizedException extends AppException {
  const UnauthorizedException([super.message = 'Sesión expirada']);
}

class ServerException extends AppException {
  const ServerException([super.message = 'Error del servidor']);
}

class ValidationException extends AppException {
  const ValidationException(super.message);
  final Map<String, String> fieldErrors = const {};
}

class NotFoundException extends AppException {
  const NotFoundException([super.message = 'Recurso no encontrado']);
}

class ConflictException extends AppException {
  const ConflictException([super.message = 'Conflicto de datos']);
}
