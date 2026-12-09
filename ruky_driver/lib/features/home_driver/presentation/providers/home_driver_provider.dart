import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../../../core/network/api_exceptions.dart';
import '../../domain/entities/driver_status.dart';
import '../../domain/entities/next_trip.dart';

// Online status
final driverStatusProvider =
    FutureProvider.autoDispose<DriverOnlineStatus>((ref) async {
  final datasource = ref.watch(homeDriverDatasourceProvider);
  return datasource.getStatus();
});

// Toggle online/offline
final toggleOnlineProvider =
    StateNotifierProvider.autoDispose<ToggleOnlineNotifier, AsyncValue<bool>>(
        (ref) {
  return ToggleOnlineNotifier(ref);
});

class ToggleOnlineNotifier extends StateNotifier<AsyncValue<bool>> {
  ToggleOnlineNotifier(this._ref) : super(const AsyncValue.data(false));

  final Ref _ref;

  void setInitialState(bool isOnline) {
    state = AsyncValue.data(isOnline);
  }

  /// Connects or disconnects. On failure the previous state is kept and the
  /// user-facing message is returned (null on success).
  Future<String?> toggle() async {
    final current = state.valueOrNull ?? false;
    state = const AsyncValue.loading();
    try {
      final datasource = _ref.read(homeDriverDatasourceProvider);
      if (current) {
        await datasource.goOffline();
      } else {
        await datasource.goOnline();
      }
      state = AsyncValue.data(!current);
      _ref.invalidate(driverStatusProvider);
      return null;
    } on Exception catch (e) {
      state = AsyncValue.data(current);
      return apiErrorMessage(e);
    }
  }
}

// Next trip
final nextTripProvider = FutureProvider.autoDispose<NextTrip?>((ref) async {
  final datasource = ref.watch(homeDriverDatasourceProvider);
  return datasource.getNextTrip();
});

// Schedule
final scheduleProvider = FutureProvider.autoDispose
    .family<List<ScheduleTrip>, ({String from, String to})>(
        (ref, params) async {
  final datasource = ref.watch(homeDriverDatasourceProvider);
  return datasource.getSchedule(from: params.from, to: params.to);
});
