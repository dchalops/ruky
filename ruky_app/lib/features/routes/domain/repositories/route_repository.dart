import '../entities/route.dart';

abstract class RouteRepository {
  Future<List<AppRoute>> getNearbyRoutes({
    required double lat,
    required double lng,
    double radiusKm = 15,
  });

  Future<AppRoute> getRouteById(String id);

  Future<List<AppRoute>> searchRoutes(String query);

  Future<List<RouteSchedule>> getSchedules({
    required String routeId,
    required String date,
  });
}
