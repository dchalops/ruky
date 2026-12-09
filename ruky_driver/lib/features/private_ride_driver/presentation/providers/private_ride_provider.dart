import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import '../../../../app/di/providers.dart';
import '../../../../core/config/env.dart';
import '../../data/datasources/dispatch_driver_datasource.dart';
import '../../domain/entities/dispatch_offer.dart';
import '../../domain/entities/private_trip.dart';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

sealed class PrivateRideDriverState {
  const PrivateRideDriverState();
}

class PrivateRideIdle extends PrivateRideDriverState {
  const PrivateRideIdle();
}

class PrivateRideOfferReceived extends PrivateRideDriverState {
  const PrivateRideOfferReceived({
    required this.offer,
    required this.remainingSeconds,
  });

  final DispatchOffer offer;
  final int remainingSeconds;
}

class PrivateRideAccepted extends PrivateRideDriverState {
  const PrivateRideAccepted(this.trip);
  final PrivateTrip trip;
}

class PrivateRideAtPickup extends PrivateRideDriverState {
  const PrivateRideAtPickup(this.trip);
  final PrivateTrip trip;
}

class PrivateRideOnTrip extends PrivateRideDriverState {
  const PrivateRideOnTrip(this.trip);
  final PrivateTrip trip;
}

class PrivateRideCompleted extends PrivateRideDriverState {
  const PrivateRideCompleted(this.trip);
  final PrivateTrip trip;
}

class PrivateRideCancelled extends PrivateRideDriverState {
  const PrivateRideCancelled(this.reason);
  final String reason;
}

class PrivateRideError extends PrivateRideDriverState {
  const PrivateRideError(this.message);
  final String message;
}

// ---------------------------------------------------------------------------
// Countdown provider (reused from Phase 1 pattern, but now integrated)
// ---------------------------------------------------------------------------

typedef VoidCallback = void Function();

final rideCountdownProvider =
    StateNotifierProvider.autoDispose<RideCountdownNotifier, int>((ref) {
  return RideCountdownNotifier();
});

class RideCountdownNotifier extends StateNotifier<int> {
  RideCountdownNotifier() : super(20);

  Timer? _timer;

  void start({required VoidCallback onExpired}) {
    _timer?.cancel();
    state = 20;
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (state <= 1) {
        _timer?.cancel();
        state = 0;
        onExpired();
      } else {
        state = state - 1;
      }
    });
  }

  void stop() {
    _timer?.cancel();
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }
}

// ---------------------------------------------------------------------------
// Notifier
// ---------------------------------------------------------------------------

final privateRideDriverStateProvider = StateNotifierProvider.autoDispose<
    PrivateRideDriverNotifier, PrivateRideDriverState>((ref) {
  return PrivateRideDriverNotifier(ref);
});

class PrivateRideDriverNotifier extends StateNotifier<PrivateRideDriverState> {
  PrivateRideDriverNotifier(this._ref) : super(const PrivateRideIdle());

  final Ref _ref;
  Timer? _countdownTimer;
  WebSocketChannel? _wsChannel;
  StreamSubscription<dynamic>? _wsSub;

  // ------- Offer lifecycle -------

  /// Called when a push notification delivers a new dispatch offer.
  void onOfferReceived(DispatchOffer offer) {
    _countdownTimer?.cancel();

    final secondsLeft = offer.expiresAt.difference(DateTime.now()).inSeconds;
    int remaining = secondsLeft > 0 && secondsLeft <= 60 ? secondsLeft : 20;
    state = PrivateRideOfferReceived(offer: offer, remainingSeconds: remaining);

    _countdownTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      remaining--;
      if (remaining <= 0) {
        _countdownTimer?.cancel();
        onOfferExpired(offer.offerId);
      } else {
        state = PrivateRideOfferReceived(
          offer: offer,
          remainingSeconds: remaining,
        );
      }
    });
  }

  /// Accept the dispatch offer. The backend assigns the trip synchronously,
  /// so the trip can be fetched right away.
  Future<void> acceptOffer(String offerId) async {
    _countdownTimer?.cancel();
    final currentState = state;
    try {
      final datasource = _ref.read(dispatchDriverDatasourceProvider);
      await datasource.respondToOffer(offerId, accepted: true);

      if (currentState is PrivateRideOfferReceived) {
        final trip = await datasource.getTrip(currentState.offer.requestId);
        if (!mounted) return;
        state = PrivateRideAccepted(trip);
        await _connectWebSocket(trip.requestId);
      }
    } catch (e) {
      if (!mounted) return;
      state = PrivateRideError(_errorMessage(e));
    }
  }

  /// Reject the dispatch offer, call API, go Idle.
  Future<void> rejectOffer(String offerId) async {
    _countdownTimer?.cancel();
    try {
      final datasource = _ref.read(dispatchDriverDatasourceProvider);
      await datasource.respondToOffer(offerId, accepted: false);
    } catch (_) {
      // Best effort — even if the API call fails, we go idle.
    }
    if (!mounted) return;
    state = const PrivateRideIdle();
  }

  /// Countdown over: just close it. Not answering is not a rejection — the
  /// server lets it expire and, if the ride is still searching, may offer it
  /// again to this driver (only an explicit "Rechazar" stops that).
  void onOfferExpired(String offerId) {
    _countdownTimer?.cancel();
    if (!mounted) return;
    state = const PrivateRideIdle();
  }

  // ------- Trip lifecycle -------

  /// Load trip from API (used when navigating to the trip page).
  Future<void> loadTrip(String requestId) async {
    try {
      final datasource = _ref.read(dispatchDriverDatasourceProvider);
      final trip = await datasource.getTrip(requestId);
      if (!mounted) return;
      _setStateFromTripStatus(trip);
      if (!_isTerminal(trip.status)) {
        await _connectWebSocket(requestId);
      }
    } catch (e) {
      if (!mounted) return;
      state = PrivateRideError(_errorMessage(e));
    }
  }

  /// Driver arrived at pickup.
  Future<void> arriveAtPickup(String requestId) async {
    await _runAction(
      (ds) => ds.arriveAtPickup(requestId),
    );
  }

  /// Start the trip (passenger boarded).
  Future<void> startTrip(String requestId) async {
    await _runAction(
      (ds) => ds.startTrip(requestId),
    );
  }

  /// Complete the trip (fare is the upfront/closed fare returned by the API).
  Future<void> completeTrip(String requestId) async {
    await _runAction(
      (ds) => ds.completeTrip(requestId),
    );
  }

  /// Cancel the trip. While ASSIGNED the request is re-dispatched to another
  /// driver; at pickup it is a passenger no-show (after the wait window).
  Future<void> cancelTrip(String requestId, {required String reason}) async {
    try {
      final datasource = _ref.read(dispatchDriverDatasourceProvider);
      await datasource.cancelTrip(requestId, reason: reason);
      if (!mounted) return;
      state = const PrivateRideCancelled('Cancelaste el viaje');
      _disconnectWebSocket();
    } catch (e) {
      if (!mounted) return;
      state = PrivateRideError(_errorMessage(e));
    }
  }

  Future<void> _runAction(
    Future<PrivateTrip> Function(DispatchDriverDatasource ds) action,
  ) async {
    try {
      final datasource = _ref.read(dispatchDriverDatasourceProvider);
      final trip = await action(datasource);
      if (!mounted) return;
      _setStateFromTripStatus(trip);
    } catch (e) {
      if (!mounted) return;
      state = PrivateRideError(_errorMessage(e));
    }
  }

  // ------- WebSocket -------

  /// Subscribes to `/ws/dispatch/request/:id?token=...` (same room as the
  /// passenger). Messages: `{"type": T, "payload": {request_id, status, ...}}`.
  Future<void> _connectWebSocket(String requestId) async {
    _disconnectWebSocket();

    final token = await _ref.read(tokenStorageProvider).getAccessToken();
    if (token == null || !mounted) return;

    final wsBaseUrl = Env.apiBaseUrl
        .replaceFirst('http://', 'ws://')
        .replaceFirst('https://', 'wss://');

    try {
      final channel = WebSocketChannel.connect(
        Uri.parse('$wsBaseUrl/ws/dispatch/request/$requestId')
            .replace(queryParameters: {'token': token}),
      );
      _wsChannel = channel;
      _wsSub = channel.stream.listen(
        (message) {
          if (message is String) _handleWsMessage(message);
        },
        onError: (_) {
          // Silent fail — trip actions still return the authoritative state.
        },
        onDone: () {
          if (identical(_wsChannel, channel)) _wsChannel = null;
        },
      );
    } catch (_) {
      // WebSocket connection failed — non-critical.
    }
  }

  void _handleWsMessage(String raw) {
    if (!mounted) return;
    try {
      final data = jsonDecode(raw) as Map<String, dynamic>;
      final type = data['type'] as String?;
      final payload = data['payload'] is Map
          ? Map<String, dynamic>.from(data['payload'] as Map)
          : const <String, dynamic>{};

      switch (type) {
        case 'DESTINATION_CHANGED':
          final currentTrip = _currentTrip;
          if (currentTrip != null) {
            final updated = currentTrip.copyWith(
              destLat: _toDouble(payload['new_dest_lat']),
              destLng: _toDouble(payload['new_dest_lng']),
              destAddress: (payload['new_dest_address'] ??
                  payload['new_dest_addr']) as String?,
              fare: _toDouble(payload['new_total']),
            );
            _setStateFromTripStatus(updated);
          }

        case 'CANCELLED':
          // Our own no-show cancel is already reflected by cancelTrip().
          if (payload['cancelled_by'] == 'DRIVER') return;
          final reason = payload['cancelled_by'] == 'CLIENT'
              ? 'Viaje cancelado por el pasajero'
              : 'Viaje cancelado';
          state = PrivateRideCancelled(reason);
          _disconnectWebSocket();

        case 'DRIVER_ARRIVED':
        case 'ON_TRIP':
        case 'COMPLETED':
          // Echo of our own actions; re-sync only if we are out of step
          // (e.g. the action was performed from another device).
          final status = payload['status'] as String?;
          final currentTrip = _currentTrip;
          if (status != null &&
              currentTrip != null &&
              currentTrip.status != status) {
            _setStateFromTripStatus(currentTrip.copyWith(status: status));
          }
      }
    } catch (_) {
      // Malformed WS message — ignore.
    }
  }

  void _disconnectWebSocket() {
    _wsSub?.cancel();
    _wsSub = null;
    _wsChannel?.sink.close();
    _wsChannel = null;
  }

  // ------- Helpers -------

  PrivateTrip? get _currentTrip {
    final s = state;
    return switch (s) {
      PrivateRideAccepted(trip: final t) => t,
      PrivateRideAtPickup(trip: final t) => t,
      PrivateRideOnTrip(trip: final t) => t,
      PrivateRideCompleted(trip: final t) => t,
      _ => null,
    };
  }

  static bool _isTerminal(String status) =>
      status == 'COMPLETED' || status == 'CANCELLED';

  static double? _toDouble(Object? v) {
    if (v is num) return v.toDouble();
    if (v is String) return double.tryParse(v);
    return null;
  }

  String _errorMessage(Object e) {
    if (e is DioException) {
      final data = e.response?.data;
      if (data is Map && data['detail'] is String) {
        return data['detail'] as String;
      }
      if (e.response == null) return 'Error de conexion';
    }
    return 'Ocurrio un error inesperado';
  }

  void _setStateFromTripStatus(PrivateTrip trip) {
    switch (trip.status) {
      case 'ASSIGNED':
        state = PrivateRideAccepted(trip);
      case 'DRIVER_ARRIVED':
        state = PrivateRideAtPickup(trip);
      case 'ON_TRIP':
        state = PrivateRideOnTrip(trip);
      case 'COMPLETED':
        state = PrivateRideCompleted(trip);
        _disconnectWebSocket();
      case 'CANCELLED':
        state = PrivateRideCancelled(
          trip.cancelReason ?? 'Viaje cancelado',
        );
        _disconnectWebSocket();
      case 'SEARCHING':
        // No longer assigned to this driver (backed out / reassigned).
        state = const PrivateRideCancelled('Ya no tienes asignado este viaje');
        _disconnectWebSocket();
      default:
        state = PrivateRideAccepted(trip);
    }
  }

  @override
  void dispose() {
    _countdownTimer?.cancel();
    _disconnectWebSocket();
    super.dispose();
  }
}
