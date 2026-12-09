import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../domain/entities/dispatch_offer.dart';
import '../../domain/entities/scheduled_ride.dart';

/// Ride requests offered to this driver right now (accept before they expire).
final pendingOffersProvider =
    FutureProvider.autoDispose<List<DispatchOffer>>((ref) {
  final timer = Timer(const Duration(seconds: 3), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  return ref.watch(dispatchDriverDatasourceProvider).myOffers();
});

/// Scheduled private rides nobody took yet (can be taken until 15 min
/// before pickup).
final availableScheduledProvider =
    FutureProvider.autoDispose<List<ScheduledRide>>((ref) {
  // Refresh by itself: new rides, status changes (driver assigned...).
  final timer = Timer(const Duration(seconds: 20), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  return ref.watch(dispatchDriverDatasourceProvider).availableScheduled();
});

/// Scheduled rides this driver took: at pickup time they are assigned to
/// them directly.
final myScheduledProvider =
    FutureProvider.autoDispose<List<ScheduledRide>>((ref) {
  // Refresh by itself: new rides, status changes (driver assigned...).
  final timer = Timer(const Duration(seconds: 20), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  return ref.watch(dispatchDriverDatasourceProvider).myScheduled();
});

/// The driver's private ride under way (assigned / at pickup / on trip).
final activePrivateTripProvider =
    FutureProvider.autoDispose<ScheduledRide?>((ref) {
  // Refresh by itself: new rides, status changes (driver assigned...).
  final timer = Timer(const Duration(seconds: 20), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  return ref.watch(dispatchDriverDatasourceProvider).activeTrip();
});
