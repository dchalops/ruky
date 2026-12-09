sealed class AppException implements Exception {
  const AppException(this.message);
  final String message;

  @override
  String toString() => message;
}

class NetworkException extends AppException {
  const NetworkException([super.message = 'Sin conexión a internet']);
}

class UnauthorizedException extends AppException {
  const UnauthorizedException([super.message = 'No autorizado']);
}

class ForbiddenException extends AppException {
  const ForbiddenException([super.message = 'Acceso denegado']);
}

class NotFoundException extends AppException {
  const NotFoundException([super.message = 'Recurso no encontrado']);
}

class ConflictException extends AppException {
  const ConflictException([super.message = 'Conflicto']);
}

class ValidationException extends AppException {
  const ValidationException([super.message = 'Datos inválidos']);
  // ignore: avoid_unused_constructor_parameters
}

class RateLimitException extends AppException {
  const RateLimitException(
      [super.message = 'Demasiados intentos. Intenta más tarde']);
}

class ServerException extends AppException {
  const ServerException([super.message = 'Error del servidor']);
}

class UnknownException extends AppException {
  const UnknownException([super.message = 'Error inesperado']);
}
