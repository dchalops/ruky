import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../data/datasources/trip_execution_remote_datasource.dart';
import '../../domain/entities/trip_instance.dart';

// Trip detail
final tripInstanceProvider =
    FutureProvider.autoDispose.family<TripInstance, String>(
  (ref, tripId) async {
    final datasource = ref.watch(tripExecutionDatasourceProvider);
    return datasource.getTripInstance(tripId);
  },
);

// Trip execution state
sealed class TripExecutionState {
  const TripExecutionState();
}

class TripExecutionIdle extends TripExecutionState {
  const TripExecutionIdle();
}

class TripExecutionLoading extends TripExecutionState {
  const TripExecutionLoading();
}

/// Trip loaded. [actionError] carries the message of the last failed action
/// (board, no-show, arrive, depart...) while keeping the trip on screen;
/// [busy] is true while an action is in flight.
class TripExecutionActive extends TripExecutionState {
  const TripExecutionActive(this.trip, {this.actionError, this.busy = false});
  final TripInstance trip;
  final String? actionError;
  final bool busy;
}

class TripExecutionCompleted extends TripExecutionState {
  const TripExecutionCompleted();
}

/// Loading the trip failed (nothing to show).
class TripExecutionError extends TripExecutionState {
  const TripExecutionError(this.message);
  final String message;
}

// Trip execution notifier
final tripExecutionProvider = StateNotifierProvider.autoDispose<
    TripExecutionNotifier, TripExecutionState>((ref) {
  return TripExecutionNotifier(ref);
});

class TripExecutionNotifier extends StateNotifier<TripExecutionState> {
  TripExecutionNotifier(this._ref) : super(const TripExecutionIdle());

  final Ref _ref;

  TripExecutionRemoteDatasource get _datasource =>
      _ref.read(tripExecutionDatasourceProvider);

  Future<void> loadTrip(String tripId) async {
    state = const TripExecutionLoading();
    try {
      final trip = await _datasource.getTripInstance(tripId);
      state = TripExecutionActive(trip);
    } on Exception catch (e) {
      state = TripExecutionError(tripErrorMessage(e));
    }
  }

  /// Runs [action] then reloads the trip. On failure the current trip stays
  /// on screen and the error is exposed through [TripExecutionActive.actionError].
  Future<void> _runAction(
    String tripId,
    Future<void> Function(TripExecutionRemoteDatasource ds) action,
  ) async {
    final current = state;
    final previous = current is TripExecutionActive ? current.trip : null;
    if (previous != null) {
      state = TripExecutionActive(previous, busy: true);
    }
    try {
      await action(_datasource);
      final trip = await _datasource.getTripInstance(tripId);
      state = TripExecutionActive(trip);
    } on Exception catch (e) {
      final message = tripErrorMessage(e);
      state = previous != null
          ? TripExecutionActive(previous, actionError: message)
          : TripExecutionError(message);
    }
  }

  Future<void> startTrip(String tripId) =>
      _runAction(tripId, (ds) => ds.startTrip(tripId));

  Future<void> completeTrip(String tripId) async {
    final current = state;
    try {
      await _datasource.completeTrip(tripId);
      state = const TripExecutionCompleted();
    } on Exception catch (e) {
      final message = tripErrorMessage(e);
      state = current is TripExecutionActive
          ? TripExecutionActive(current.trip, actionError: message)
          : TripExecutionError(message);
    }
  }

  Future<void> boardPassenger(String tripId, String bookingId) =>
      _runAction(tripId, (ds) => ds.boardPassenger(tripId, bookingId));

  Future<void> markNoShow(String tripId, String bookingId) =>
      _runAction(tripId, (ds) => ds.markNoShow(tripId, bookingId));

  Future<void> arriveAtStop(String tripId, String stopId) =>
      _runAction(tripId, (ds) => ds.arriveAtStop(tripId, stopId));

  Future<void> departStop(String tripId, String stopId) =>
      _runAction(tripId, (ds) => ds.departStop(tripId, stopId));
}
