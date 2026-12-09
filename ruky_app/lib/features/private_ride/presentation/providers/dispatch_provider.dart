import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:uuid/uuid.dart';

import '../../../../app/di/providers.dart';
import '../../data/datasources/dispatch_remote_datasource.dart';
import '../../data/datasources/dispatch_ws_datasource.dart';
import '../../domain/entities/dispatch_quote.dart';
import '../../domain/entities/dispatch_request.dart';

// ── Sealed dispatch state ──

sealed class DispatchState {
  const DispatchState();
}

class DispatchIdle extends DispatchState {
  const DispatchIdle();
}

class DispatchQuoting extends DispatchState {
  const DispatchQuoting();
}

class DispatchQuoted extends DispatchState {
  const DispatchQuoted(this.quote);
  final DispatchQuote quote;
}

class DispatchSearching extends DispatchState {
  const DispatchSearching(this.requestId);
  final String requestId;
}

/// Scheduled ride waiting for its time (no driver search yet).
class DispatchScheduled extends DispatchState {
  const DispatchScheduled(this.request);
  final DispatchRequest request;
}

class DispatchAssigned extends DispatchState {
  const DispatchAssigned(this.request);
  final DispatchRequest request;
}

class DispatchDriverArrived extends DispatchState {
  const DispatchDriverArrived(this.request);
  final DispatchRequest request;
}

class DispatchOnTrip extends DispatchState {
  const DispatchOnTrip(this.request);
  final DispatchRequest request;
}

class DispatchCompleted extends DispatchState {
  const DispatchCompleted(this.request);
  final DispatchRequest request;
}

class DispatchCancelled extends DispatchState {
  const DispatchCancelled(this.reason);
  final String reason;
}

class DispatchError extends DispatchState {
  const DispatchError(this.message);
  final String message;
}

class DispatchDestinationChangePreview extends DispatchState {
  const DispatchDestinationChangePreview({
    required this.request,
    required this.change,
  });
  final DispatchRequest request;
  final DestinationChange change;
}

// ── Providers ──

final dispatchDatasourceProvider = Provider<DispatchRemoteDatasource>((ref) {
  return DispatchRemoteDatasource(ref.watch(dioProvider));
});

/// Private rides not finished yet: scheduled, searching, assigned, driver
/// arrived or on trip (soonest first: on-demand, then by scheduled time).
final myActiveRidesProvider =
    FutureProvider.autoDispose<List<DispatchRequest>>((ref) async {
  // Refresh by itself: new rides, status changes (driver assigned...).
  final timer = Timer(const Duration(seconds: 20), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  final rides = await ref.watch(dispatchDatasourceProvider).listMyRequests(
        status: 'SEARCHING,ASSIGNED,DRIVER_ARRIVED,ON_TRIP,SCHEDULED',
      );
  rides.sort((a, b) {
    final sa = a.scheduledAt, sb = b.scheduledAt;
    if (sa == null && sb == null) return 0;
    if (sa == null) return -1;
    if (sb == null) return 1;
    return sa.compareTo(sb);
  });
  return rides;
});

/// Finished private rides (completed / cancelled), newest first.
final myRideHistoryProvider =
    FutureProvider.autoDispose<List<DispatchRequest>>((ref) {
  return ref
      .watch(dispatchDatasourceProvider)
      .listMyRequests(status: 'COMPLETED,CANCELLED', limit: 50);
});

final dispatchStateProvider =
    StateNotifierProvider.autoDispose<DispatchNotifier, DispatchState>((ref) {
  final datasource = ref.watch(dispatchDatasourceProvider);
  final tokenStorage = ref.watch(tokenStorageProvider);
  final notifier = DispatchNotifier(
    datasource: datasource,
    tokenStorage: tokenStorage,
  );
  ref.onDispose(notifier.cleanup);
  return notifier;
});

// ── Notifier ──

class DispatchNotifier extends StateNotifier<DispatchState> {
  DispatchNotifier({
    required DispatchRemoteDatasource datasource,
    required this.tokenStorage,
  })  : _datasource = datasource,
        super(const DispatchIdle());

  final DispatchRemoteDatasource _datasource;
  final dynamic tokenStorage;
  DispatchWsDatasource? _ws;
  StreamSubscription<DispatchEvent>? _wsSub;
  String? _activeRequestId;

  /// Safety net for the WebSocket: an event broadcast while the socket was
  /// reconnecting (or before this notifier existed) is never replayed, so the
  /// passenger stayed on "Buscando conductor" after a driver accepted.
  /// While the ride is live the state is re-read from the server every 5 s.
  Timer? _pollTimer;
  static const _pollInterval = Duration(seconds: 5);

  /// The request this notifier is attached to (null when idle).
  String? get activeRequestId => _activeRequestId;

  // ── Get quote ──

  Future<void> getQuote({
    required double originLat,
    required double originLng,
    required double destLat,
    required double destLng,
    String? categoryId,
    DateTime? scheduledAt,
  }) async {
    state = const DispatchQuoting();
    try {
      final quote = await _datasource.getQuote(
        originLat: originLat,
        originLng: originLng,
        destLat: destLat,
        destLng: destLng,
        categoryId: categoryId,
        scheduledAt: scheduledAt,
      );
      if (!mounted) return;
      state = DispatchQuoted(quote);
    } catch (e) {
      if (!mounted) return;
      state = DispatchError(_errorMessage(e));
    }
  }

  // ── Confirm request ──

  Future<void> confirmRequest({
    required String quoteId,
    required String originAddress,
    required String destAddress,
    String? paymentMethodId,
    DateTime? scheduledAt,
  }) async {
    final idempotencyKey = const Uuid().v4();
    try {
      final request = await _datasource.createRequest(
        quoteId: quoteId,
        originAddress: originAddress,
        destAddress: destAddress,
        idempotencyKey: idempotencyKey,
        paymentMethodId: paymentMethodId,
        scheduledAt: scheduledAt,
      );
      if (!mounted) return;
      _activeRequestId = request.requestId;
      if (request.isScheduled || scheduledAt != null) {
        // No live search yet: show the booking; tracking resumes later.
        state = DispatchScheduled(
          request.scheduledAt != null
              ? request
              : request.copyWith(
                  status: 'SCHEDULED', scheduledAt: scheduledAt?.toUtc()),
        );
        await _refresh(request.requestId);
        return;
      }
      state = DispatchSearching(request.requestId);
      await _connectWebSocket(request.requestId);
      // Catch up on anything broadcast before the socket was open.
      await _refresh(request.requestId);
    } catch (e) {
      if (!mounted) return;
      state = DispatchError(_errorMessage(e));
    }
  }

  /// Re-attaches to an existing request (e.g. tracking page opened from a
  /// notification): loads its current state and subscribes to updates.
  Future<void> resume(String requestId) async {
    _activeRequestId = requestId;
    await _refresh(requestId);
    if (!mounted) return;
    final s = state;
    if (s is! DispatchCompleted &&
        s is! DispatchCancelled &&
        s is! DispatchScheduled &&
        s is! DispatchError) {
      await _connectWebSocket(requestId);
    }
  }

  // ── Cancel ──

  Future<void> cancel(String requestId, {String? reason}) async {
    try {
      final result = await _datasource.cancelRequest(requestId, reason: reason);
      _disposeWs();
      if (!mounted) return;
      state = DispatchCancelled(
        result.cancellationFee > 0
            ? 'Viaje cancelado. Cargo por cancelación: '
                '\$${result.cancellationFee.toStringAsFixed(2)}'
            : 'Cancelado por el usuario',
      );
    } catch (e) {
      if (!mounted) return;
      state = DispatchError(_errorMessage(e));
    }
  }

  // ── Change destination ──

  Future<void> changeDestination(
    String requestId, {
    required double newDestLat,
    required double newDestLng,
    required String newDestAddress,
  }) async {
    final currentRequest = _currentRequest;
    try {
      final change = await _datasource.changeDestination(
        requestId,
        newDestLat: newDestLat,
        newDestLng: newDestLng,
        newDestAddress: newDestAddress,
      );
      if (!mounted) return;

      if (currentRequest != null) {
        state = DispatchDestinationChangePreview(
          request: currentRequest,
          change: change,
        );
      }
    } catch (e) {
      if (!mounted) return;
      state = DispatchError(_errorMessage(e));
    }
  }

  // ── Confirm destination change ──

  Future<void> confirmDestinationChange(String requestId) async {
    final currentState = state;
    if (currentState is! DispatchDestinationChangePreview) return;
    try {
      await _datasource.confirmDestinationChange(
        requestId,
        changeId: currentState.change.changeId,
      );
      if (!mounted) return;

      final change = currentState.change;
      _setFromRequest(
        currentState.request.copyWith(
          distanceKm: change.newDistanceKm,
          tripDurationSeconds: change.newDurationSeconds,
          finalFare: change.newFare,
          destLat: change.newDestLat,
          destLng: change.newDestLng,
          destAddress: change.newDestAddress,
        ),
      );
    } catch (e) {
      if (!mounted) return;
      state = DispatchError(_errorMessage(e));
    }
  }

  /// Discards a destination-change preview and returns to the trip view.
  void dismissDestinationChange() {
    final currentState = state;
    if (currentState is DispatchDestinationChangePreview) {
      _setFromRequest(currentState.request);
    }
  }

  // ── Reset to idle ──

  void reset() {
    _disposeWs();
    _activeRequestId = null;
    state = const DispatchIdle();
  }

  // ── WebSocket connection ──

  Future<void> _connectWebSocket(String requestId) async {
    final token = await tokenStorage.getAccessToken() as String?;
    if (!mounted) return;
    if (token == null) {
      state = const DispatchError('No se encontro token de autenticacion');
      return;
    }

    _disposeWs();
    _ws = DispatchWsDatasource(requestId: requestId, token: token);
    _wsSub = _ws!.events.listen(_handleWsEvent);
    _ws!.connect();
    _pollTimer = Timer.periodic(_pollInterval, (_) => _poll(requestId));
  }

  void _poll(String requestId) {
    if (!mounted || _activeRequestId != requestId) return;
    final s = state;
    if (s is DispatchSearching ||
        s is DispatchAssigned ||
        s is DispatchDriverArrived ||
        s is DispatchOnTrip) {
      _refresh(requestId);
    }
  }

  void _handleWsEvent(DispatchEvent event) {
    if (!mounted) return;
    final requestId = event.requestId ?? _currentRequestId;
    if (requestId == null) return;

    switch (event.type) {
      case DispatchEventType.driverFound:
        // An offer went out to a candidate driver; still searching.
        break;

      case DispatchEventType.driverAccepted:
        final base = _currentRequest ??
            DispatchRequest(requestId: requestId, status: 'ASSIGNED');
        state = DispatchAssigned(
          base.copyWith(
            status: 'ASSIGNED',
            driver: event.driver,
            vehicle: event.vehicle,
            pickupETASeconds: event.pickupETASeconds,
          ),
        );
        // Fill in fare/addresses from the server.
        _refresh(requestId);

      case DispatchEventType.driverArrived:
        _transition(requestId, 'DRIVER_ARRIVED');

      case DispatchEventType.onTrip:
        _transition(requestId, 'ON_TRIP');

      case DispatchEventType.locationUpdate:
        _handleLocationUpdate(event);

      case DispatchEventType.completed:
        final base = _currentRequest ??
            DispatchRequest(requestId: requestId, status: 'COMPLETED');
        state = DispatchCompleted(
          base.copyWith(
            status: 'COMPLETED',
            finalFare: event.finalFare,
            currency: event.currency,
            tripDurationSeconds: event.tripDurationSeconds,
            distanceKm: event.distanceKm,
          ),
        );
        _disposeWs();

      case DispatchEventType.cancelled:
        _disposeWs();
        state = DispatchCancelled(
          _cancelText(
            event.cancelReason,
            event.cancelledBy,
            event.cancellationFee,
            noShow: event.noShow,
          ),
        );

      case DispatchEventType.driverCancelled:
        // The driver backed out before pickup; dispatch looks for another one.
        state = DispatchSearching(requestId);

      case DispatchEventType.destinationChanged:
        final current = _currentRequest;
        if (current != null && state is! DispatchDestinationChangePreview) {
          _setFromRequest(
            current.copyWith(
              finalFare: event.newTotal,
              destLat: event.newDestLat,
              destLng: event.newDestLng,
              destAddress: event.newDestAddress,
            ),
          );
        }

      case DispatchEventType.unknown:
        break;
    }
  }

  /// Moves to [status] keeping the known request data, or re-syncs from the
  /// server when no request is held yet (e.g. a missed DRIVER_ACCEPTED).
  void _transition(String requestId, String status) {
    final current = _currentRequest;
    if (current == null) {
      _refresh(requestId);
      return;
    }
    _setFromRequest(current.copyWith(status: status));
  }

  /// Loads the authoritative request state from the server.
  Future<void> _refresh(String requestId) async {
    try {
      final server = await _datasource.getRequest(requestId);
      if (!mounted) return;
      final current = _currentRequest;
      _setFromRequest(current != null ? current.mergeServer(server) : server);
    } catch (_) {
      // Best effort: WS events keep driving the state.
    }
  }

  void _setFromRequest(DispatchRequest request) {
    switch (request.status) {
      case 'SCHEDULED':
        state = DispatchScheduled(request);
      case 'SEARCHING':
        // Do not emit a new SEARCHING state when already searching.
        if (state is! DispatchSearching) {
          state = DispatchSearching(request.requestId);
        }
      case 'ASSIGNED':
        state = DispatchAssigned(request);
      case 'DRIVER_ARRIVED':
        state = DispatchDriverArrived(request);
      case 'ON_TRIP':
        state = DispatchOnTrip(request);
      case 'COMPLETED':
        state = DispatchCompleted(request);
        _disposeWs();
      case 'CANCELLED':
        state = DispatchCancelled(
          _cancelText(
            request.cancelReason,
            request.cancelledBy,
            request.cancellationFee,
          ),
        );
        _disposeWs();
    }
  }

  String _cancelText(
    String? reason,
    String? cancelledBy,
    double? fee, {
    bool noShow = false,
  }) {
    final amount = fee ?? 0;
    final feeText = amount > 0
        ? ' Cargo por cancelación: \$${amount.toStringAsFixed(2)}'
        : '';
    if (reason == 'NO_DRIVERS_AVAILABLE') {
      return 'No encontramos conductores disponibles. '
          'Intenta de nuevo en unos minutos.';
    }
    if (cancelledBy == 'DRIVER') {
      return noShow || reason == 'PASSENGER_NO_SHOW'
          ? 'El conductor cancelo porque no te presentaste.$feeText'
          : 'El conductor cancelo el viaje.$feeText';
    }
    if (cancelledBy == 'CLIENT') {
      return 'Cancelado por el usuario.$feeText';
    }
    return 'El viaje fue cancelado.$feeText';
  }

  String _errorMessage(Object e) {
    if (e is DioException) {
      final data = e.response?.data;
      if (data is Map && data['detail'] is String) {
        return data['detail'] as String;
      }
      if (e.response == null) return 'Error de conexión';
    }
    return 'Ocurrio un error inesperado';
  }

  void _handleLocationUpdate(DispatchEvent event) {
    final currentState = state;

    if (currentState is DispatchAssigned &&
        currentState.request.driver != null) {
      final updatedDriver = currentState.request.driver!.copyWith(
        lat: event.lat,
        lng: event.lng,
        heading: event.heading,
      );
      state = DispatchAssigned(
        currentState.request.copyWith(
          driver: updatedDriver,
          pickupETASeconds: event.pickupETASeconds,
        ),
      );
    } else if (currentState is DispatchDriverArrived &&
        currentState.request.driver != null) {
      final updatedDriver = currentState.request.driver!.copyWith(
        lat: event.lat,
        lng: event.lng,
        heading: event.heading,
      );
      state = DispatchDriverArrived(
        currentState.request.copyWith(driver: updatedDriver),
      );
    } else if (currentState is DispatchOnTrip &&
        currentState.request.driver != null) {
      final updatedDriver = currentState.request.driver!.copyWith(
        lat: event.lat,
        lng: event.lng,
        heading: event.heading,
      );
      state = DispatchOnTrip(
        currentState.request.copyWith(driver: updatedDriver),
      );
    }
  }

  // ── Helpers ──

  String? get _currentRequestId {
    final s = state;
    if (s is DispatchSearching) return s.requestId;
    return _currentRequest?.requestId ?? _activeRequestId;
  }

  DispatchRequest? get _currentRequest {
    final s = state;
    if (s is DispatchAssigned) return s.request;
    if (s is DispatchDriverArrived) return s.request;
    if (s is DispatchOnTrip) return s.request;
    if (s is DispatchCompleted) return s.request;
    if (s is DispatchDestinationChangePreview) return s.request;
    return null;
  }

  void _disposeWs() {
    _pollTimer?.cancel();
    _pollTimer = null;
    _wsSub?.cancel();
    _wsSub = null;
    _ws?.dispose();
    _ws = null;
  }

  void cleanup() {
    _disposeWs();
  }
}
