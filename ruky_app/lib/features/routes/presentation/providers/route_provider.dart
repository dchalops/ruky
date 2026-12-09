import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../../../core/constants/app_constants.dart';
import '../../data/datasources/route_remote_datasource.dart';
import '../../data/repositories/route_repository_impl.dart';
import '../../domain/entities/route.dart';
import '../../domain/repositories/route_repository.dart';

final routeRemoteDatasourceProvider = Provider<RouteRemoteDatasource>((ref) {
  return RouteRemoteDatasource(ref.watch(dioProvider));
});

final routeRepositoryProvider = Provider<RouteRepository>((ref) {
  return RouteRepositoryImpl(ref.watch(routeRemoteDatasourceProvider));
});

// ── Nearby routes ──

final nearbyRoutesProvider =
    FutureProvider.autoDispose<List<AppRoute>>((ref) async {
  final repo = ref.watch(routeRepositoryProvider);
  return repo.getNearbyRoutes(
    lat: AppConstants.quitoLat,
    lng: AppConstants.quitoLng,
  );
});

// ── Route detail ──

final routeDetailProvider =
    FutureProvider.autoDispose.family<AppRoute, String>((ref, routeId) async {
  final repo = ref.watch(routeRepositoryProvider);
  return repo.getRouteById(routeId);
});

// ── Route schedules ──

final routeSchedulesProvider = FutureProvider.autoDispose
    .family<List<RouteSchedule>, ({String routeId, String date})>(
        (ref, params) async {
  final repo = ref.watch(routeRepositoryProvider);
  return repo.getSchedules(routeId: params.routeId, date: params.date);
});

// ── Route search with debounce ──

final routeSearchQueryProvider = StateProvider<String>((ref) => '');

final routeSearchResultsProvider =
    FutureProvider.autoDispose<List<AppRoute>>((ref) async {
  final query = ref.watch(routeSearchQueryProvider);
  if (query.trim().length < 2) return [];

  // Debounce
  await Future<void>.delayed(AppConstants.debounceDelay);
  if (ref.watch(routeSearchQueryProvider) != query) {
    throw Exception('debounce');
  }

  final repo = ref.watch(routeRepositoryProvider);
  return repo.searchRoutes(query);
});
