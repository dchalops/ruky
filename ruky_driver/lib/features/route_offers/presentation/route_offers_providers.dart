import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../../app/di/providers.dart';
import '../data/route_offers_repository.dart';
import '../domain/route_offer.dart';

/// Wall-clock time in Quito (UTC-5, no DST): schedules are in this zone.
DateTime serviceNow() =>
    DateTime.now().toUtc().subtract(const Duration(hours: 5));

final routeOffersRepositoryProvider = Provider<RouteOffersRepository>(
  (ref) => RouteOffersRepository(ref.watch(dioProvider)),
);

/// Day shown in "Rutas disponibles" (yyyy-MM-dd), defaults to today in Quito.
final routeOffersDateProvider = StateProvider<String>(
  (ref) => DateFormat('yyyy-MM-dd').format(serviceNow()),
);

/// Show only schedules with passengers waiting for a unit.
final routeOffersOnlyWaitingProvider = StateProvider<bool>((ref) => false);

final routeOffersProvider =
    FutureProvider.autoDispose.family<List<RouteOffer>, String>((ref, date) {
  return ref.watch(routeOffersRepositoryProvider).offers(date);
});
