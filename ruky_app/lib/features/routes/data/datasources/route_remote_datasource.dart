import 'package:dio/dio.dart';

class RouteRemoteDatasource {
  const RouteRemoteDatasource(this._dio);

  final Dio _dio;

  Future<List<Map<String, dynamic>>> getNearbyRoutes({
    required double lat,
    required double lng,
    double radiusKm = 15,
  }) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/routes/nearby',
      queryParameters: {
        'lat': lat,
        'lng': lng,
        'radiusKm': radiusKm,
      },
    );
    final data = response.data!['data'] as List<dynamic>;
    return data.cast<Map<String, dynamic>>();
  }

  Future<Map<String, dynamic>> getRouteById(String id) async {
    final response = await _dio.get<Map<String, dynamic>>('/api/v1/routes/$id');
    return response.data!;
  }

  Future<List<Map<String, dynamic>>> searchRoutes(String query) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/routes/search',
      queryParameters: {'q': query},
    );
    final data = response.data!['data'] as List<dynamic>;
    return data.cast<Map<String, dynamic>>();
  }

  Future<List<Map<String, dynamic>>> getSchedules({
    required String routeId,
    required String date,
  }) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/routes/$routeId/schedules',
      queryParameters: {'date': date},
    );
    final data = response.data!['data'] as List<dynamic>;
    return data.cast<Map<String, dynamic>>();
  }
}
