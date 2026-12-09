import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../data/datasources/tracking_ws_datasource.dart';
import '../../domain/entities/tracking_event.dart';

// ── Tracking state ──

class TrackingState {
  const TrackingState({
    this.driverLat,
    this.driverLng,
    this.driverHeading,
    this.tripStatus = TripStatus.driverOnTheWay,
    this.estimatedArrival,
  });

  final double? driverLat;
  final double? driverLng;
  final double? driverHeading;
  final TripStatus tripStatus;
  final String? estimatedArrival;

  TrackingState copyWith({
    double? driverLat,
    double? driverLng,
    double? driverHeading,
    TripStatus? tripStatus,
    String? estimatedArrival,
  }) {
    return TrackingState(
      driverLat: driverLat ?? this.driverLat,
      driverLng: driverLng ?? this.driverLng,
      driverHeading: driverHeading ?? this.driverHeading,
      tripStatus: tripStatus ?? this.tripStatus,
      estimatedArrival: estimatedArrival ?? this.estimatedArrival,
    );
  }
}

enum TripStatus {
  driverOnTheWay,
  driverArrived,
  tripStarted,
  tripCompleted,
}

// ── Notifier ──

final trackingProvider = StateNotifierProvider.autoDispose
    .family<TrackingNotifier, TrackingState, String>((ref, bookingId) {
  final tokenStorage = ref.watch(tokenStorageProvider);
  final notifier = TrackingNotifier(
    bookingId: bookingId,
    tokenStorage: tokenStorage,
    dio: ref.watch(dioProvider),
  );
  ref.onDispose(notifier.dispose);
  return notifier;
});

/// Driver position for a booking. Two sources, whichever arrives first:
/// - the trip WebSocket (room = the booking's **trip instance**, where
///   location-service broadcasts the driver's pings);
/// - `GET /api/v1/locations/trips/booking/:id/driver` every 5 s (last known
///   position right away, and works on networks that cut WebSockets).
class TrackingNotifier extends StateNotifier<TrackingState> {
  TrackingNotifier({
    required this.bookingId,
    required this.tokenStorage,
    required this.dio,
  }) : super(const TrackingState()) {
    _init();
  }

  final String bookingId;
  final dynamic tokenStorage;
  final Dio dio;
  TrackingWsDatasource? _ws;
  StreamSubscription<TrackingEvent>? _sub;
  Timer? _poll;
  bool _disposed = false;
  DateTime? _lastWsUpdate;

  static const _pollEvery = Duration(seconds: 5);

  Future<String?> _token() async =>
      await tokenStorage.getAccessToken() as String?;

  Future<void> _init() async {
    _pollDriver();
    _poll = Timer.periodic(_pollEvery, (_) => _pollDriver());

    final tripId = await _tripInstanceId();
    if (_disposed || tripId == null || tripId.isEmpty) return;
    _ws = TrackingWsDatasource(tripInstanceId: tripId, token: _token);
    _sub = _ws!.events.listen(_handleEvent);
    _ws!.connect();
  }

  Future<String?> _tripInstanceId() async {
    for (var attempt = 0; attempt < 3 && !_disposed; attempt++) {
      try {
        final res =
            await dio.get<Map<String, dynamic>>('/api/v1/bookings/$bookingId');
        return res.data?['tripInstanceId'] as String?;
      } on Exception {
        await Future<void>.delayed(const Duration(seconds: 3));
      }
    }
    return null;
  }

  Future<void> _pollDriver() async {
    // The WebSocket is live: no need to ask.
    final ws = _lastWsUpdate;
    if (ws != null && DateTime.now().difference(ws) < _pollEvery * 2) return;
    try {
      final res = await dio.get<Map<String, dynamic>>(
        '/api/v1/locations/trips/booking/$bookingId/driver',
      );
      if (_disposed) return;
      final data = res.data ?? const {};
      if (data['ended'] == true) {
        _poll?.cancel();
        if (data['status'] == 'COMPLETED') {
          state = state.copyWith(tripStatus: TripStatus.tripCompleted);
        }
        return;
      }
      final d = data['driver'];
      if (d is Map) {
        final lat = (d['lat'] as num?)?.toDouble();
        final lng = (d['lng'] as num?)?.toDouble();
        if (lat != null && lng != null && !(lat == 0 && lng == 0)) {
          state = state.copyWith(
            driverLat: lat,
            driverLng: lng,
            driverHeading: (d['heading'] as num?)?.toDouble(),
          );
        }
      }
      final status = switch (data['status']) {
        'DRIVER_ARRIVED' => TripStatus.driverArrived,
        'ON_BOARD' => TripStatus.tripStarted,
        _ => null,
      };
      if (status != null) state = state.copyWith(tripStatus: status);
    } on Exception {
      // Next round; the WebSocket may still deliver.
    }
  }

  void _handleEvent(TrackingEvent event) {
    switch (event.type) {
      case TrackingEventType.locationUpdate:
        if (event.lat == null || event.lng == null) return;
        _lastWsUpdate = DateTime.now();
        state = state.copyWith(
          driverLat: event.lat,
          driverLng: event.lng,
          driverHeading: event.heading,
          estimatedArrival: event.estimatedArrival,
        );
      case TrackingEventType.driverOnTheWay:
        state = state.copyWith(tripStatus: TripStatus.driverOnTheWay);
      case TrackingEventType.driverArrived:
        state = state.copyWith(tripStatus: TripStatus.driverArrived);
      case TrackingEventType.tripStarted:
        state = state.copyWith(tripStatus: TripStatus.tripStarted);
      case TrackingEventType.tripCompleted:
        state = state.copyWith(tripStatus: TripStatus.tripCompleted);
      case TrackingEventType.unknown:
        break;
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _poll?.cancel();
    _sub?.cancel();
    _ws?.dispose();
    super.dispose();
  }
}
