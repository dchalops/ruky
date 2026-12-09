import 'package:dio/dio.dart';

/// Lightweight mock adapter for Dio that returns preconfigured responses.
/// Used in both unit and integration tests.
class MockDioAdapter implements HttpClientAdapter {
  final _handlers = <_MockHandler>[];

  void onGet(String path, {required dynamic data, int statusCode = 200}) {
    _handlers.add(_MockHandler('GET', path, data, statusCode));
  }

  void onPost(String path, {required dynamic data, int statusCode = 200}) {
    _handlers.add(_MockHandler('POST', path, data, statusCode));
  }

  void onPatch(String path, {required dynamic data, int statusCode = 200}) {
    _handlers.add(_MockHandler('PATCH', path, data, statusCode));
  }

  void onDelete(String path, {required dynamic data, int statusCode = 200}) {
    _handlers.add(_MockHandler('DELETE', path, data, statusCode));
  }

  void reset() => _handlers.clear();

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<List<int>>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    final method = options.method.toUpperCase();
    final path = options.path;

    for (final handler in _handlers) {
      if (handler.method == method && path.contains(handler.path)) {
        final body = handler.data is String
            ? handler.data as String
            : handler.data.toString();
        return ResponseBody.fromString(
          body,
          handler.statusCode,
          headers: {
            'content-type': ['application/json'],
          },
        );
      }
    }

    return ResponseBody.fromString(
      '{"error": "No mock for $method $path"}',
      404,
      headers: {
        'content-type': ['application/json'],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

class _MockHandler {
  const _MockHandler(this.method, this.path, this.data, this.statusCode);
  final String method;
  final String path;
  final dynamic data;
  final int statusCode;
}
