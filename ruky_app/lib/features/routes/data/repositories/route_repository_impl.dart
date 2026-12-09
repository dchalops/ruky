import 'dart:convert';

import '../../../../core/storage/hive_boxes.dart';
import '../../domain/entities/route.dart';
import '../../domain/repositories/route_repository.dart';
import '../datasources/route_remote_datasource.dart';

class RouteRepositoryImpl implements RouteRepository {
  const RouteRepositoryImpl(this._remote);

  final RouteRemoteDatasource _remote;

  @override
  Future<List<AppRoute>> getNearbyRoutes({
    required double lat,
    required double lng,
    double radiusKm = 15,
  }) async {
    final data = await _remote.getNearbyRoutes(
      lat: lat,
      lng: lng,
      radiusKm: radiusKm,
    );

    final routes = data.map(AppRoute.fromJson).toList();

    // Cache result
    HiveBoxes.routesCache.put(
      'nearby',
      jsonEncode(data),
    );

    return routes;
  }

  @override
  Future<AppRoute> getRouteById(String id) async {
    final data = await _remote.getRouteById(id);
    return AppRoute.fromJson(data);
  }

  @override
  Future<List<AppRoute>> searchRoutes(String query) async {
    final data = await _remote.searchRoutes(query);
    return data.map(AppRoute.fromJson).toList();
  }

  @override
  Future<List<RouteSchedule>> getSchedules({
    required String routeId,
    required String date,
  }) async {
    final data = await _remote.getSchedules(routeId: routeId, date: date);
    return data.map(RouteSchedule.fromJson).toList();
  }
}
