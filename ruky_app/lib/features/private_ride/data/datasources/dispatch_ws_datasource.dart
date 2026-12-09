import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:logger/logger.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import '../../../../core/config/env.dart';
import '../../../../core/constants/app_constants.dart';
import '../../domain/entities/dispatch_request.dart';
import '../../domain/entities/json_parsing.dart';

/// Message types broadcast by dispatch-service on
/// `/ws/dispatch/request/:id`. Envelope: `{"type": T, "payload": {...}}`;
/// every payload carries `request_id` and `status`.
enum DispatchEventType {
  /// An offer was sent to a candidate driver (request still SEARCHING).
  driverFound,
  driverAccepted,
  driverArrived,
  onTrip,
  locationUpdate,
  completed,
  cancelled,

  /// The assigned driver backed out; request is SEARCHING again.
  driverCancelled,
  destinationChanged,
  unknown;

  static DispatchEventType fromString(String? value) {
    switch (value) {
      case 'DRIVER_FOUND':
        return DispatchEventType.driverFound;
      case 'DRIVER_ACCEPTED':
        return DispatchEventType.driverAccepted;
      case 'DRIVER_ARRIVED':
        return DispatchEventType.driverArrived;
      case 'ON_TRIP':
        return DispatchEventType.onTrip;
      case 'LOCATION_UPDATE':
        return DispatchEventType.locationUpdate;
      case 'COMPLETED':
        return DispatchEventType.completed;
      case 'CANCELLED':
        return DispatchEventType.cancelled;
      case 'DRIVER_CANCELLED':
        return DispatchEventType.driverCancelled;
      case 'DESTINATION_CHANGED':
        return DispatchEventType.destinationChanged;
      default:
        return DispatchEventType.unknown;
    }
  }
}

class DispatchEvent {
  const DispatchEvent({
    required this.type,
    this.requestId,
    this.status,
    this.driver,
    this.vehicle,
    this.pickupETASeconds,
    this.lat,
    this.lng,
    this.heading,
    this.finalFare,
    this.currency,
    this.tripDurationSeconds,
    this.distanceKm,
    this.cancelReason,
    this.cancelledBy,
    this.cancellationFee,
    this.noShow = false,
    this.newDestLat,
    this.newDestLng,
    this.newDestAddress,
    this.newTotal,
  });

  final DispatchEventType type;
  final String? requestId;
  final String? status;
  final DriverInfo? driver;
  final VehicleInfo? vehicle;
  final int? pickupETASeconds;
  final double? lat;
  final double? lng;
  final double? heading;
  final double? finalFare;
  final String? currency;
  final int? tripDurationSeconds;
  final double? distanceKm;
  final String? cancelReason;
  final String? cancelledBy;
  final double? cancellationFee;
  final bool noShow;
  final double? newDestLat;
  final double? newDestLng;
  final String? newDestAddress;
  final double? newTotal;

  factory DispatchEvent.fromJson(Map<String, dynamic> json) {
    final raw = json['payload'];
    final p = raw is Map ? Map<String, dynamic>.from(raw) : json;
    final driverId = parseString(p['driver_id']);
    return DispatchEvent(
      type: DispatchEventType.fromString(json['type'] as String?),
      requestId: parseString(p['request_id']),
      status: parseString(p['status']),
      driver: p['driver'] is Map
          ? DriverInfo.fromJson(Map<String, dynamic>.from(p['driver'] as Map))
          : (driverId != null ? DriverInfo.placeholder(driverId) : null),
      vehicle: p['vehicle'] is Map
          ? VehicleInfo.fromJson(Map<String, dynamic>.from(p['vehicle'] as Map))
          : null,
      pickupETASeconds: parseInt(p['pickup_eta_seconds']),
      lat: parseDouble(p['lat']),
      lng: parseDouble(p['lng']),
      heading: parseDouble(p['heading']),
      finalFare: parseDouble(p['final_fare']),
      currency: parseString(p['currency']),
      tripDurationSeconds: parseInt(p['trip_duration_seconds']),
      distanceKm: parseDouble(p['distance_km']),
      cancelReason: parseString(p['reason']),
      cancelledBy: parseString(p['cancelled_by']),
      cancellationFee: parseDouble(p['cancellation_fee']),
      noShow: p['no_show'] == true,
      newDestLat: parseDouble(p['new_dest_lat']),
      newDestLng: parseDouble(p['new_dest_lng']),
      newDestAddress:
          parseString(p['new_dest_address']) ?? parseString(p['new_dest_addr']),
      newTotal: parseDouble(p['new_total']),
    );
  }
}

class DispatchWsDatasource {
  DispatchWsDatasource({
    required String requestId,
    required String token,
  })  : _requestId = requestId,
        _token = token;

  final String _requestId;
  final String _token;
  final _logger = Logger();

  WebSocketChannel? _channel;
  final _eventController = StreamController<DispatchEvent>.broadcast();
  Timer? _reconnectTimer;
  int _reconnectAttempts = 0;
  bool _disposed = false;

  Stream<DispatchEvent> get events => _eventController.stream;

  void connect() {
    if (_disposed) return;
    _doConnect();
  }

  void _doConnect() {
    final uri = Uri.parse(
      '${Env.wsBaseUrl}/ws/dispatch/request/$_requestId?token=$_token',
    );

    _logger.d('Dispatch WS connecting to $uri');
    _channel = WebSocketChannel.connect(uri);

    _channel!.stream.listen(
      (data) {
        _reconnectAttempts = 0;
        if (_disposed) return;
        try {
          final json = jsonDecode(data as String) as Map<String, dynamic>;
          final event = DispatchEvent.fromJson(json);
          _eventController.add(event);
        } catch (e) {
          // Malformed or unexpected message: ignore it, keep the socket.
          _logger.e('Dispatch WS parse error: $e');
        }
      },
      onDone: () {
        _logger.w('Dispatch WS closed');
        _scheduleReconnect();
      },
      onError: (Object error) {
        _logger.e('Dispatch WS error: $error');
        _scheduleReconnect();
      },
    );
  }

  void _scheduleReconnect() {
    if (_disposed) return;
    _reconnectAttempts++;

    final delayMs = min(
      AppConstants.wsReconnectBaseDelay.inMilliseconds *
          (1 << _reconnectAttempts),
      AppConstants.wsReconnectMaxDelay.inMilliseconds,
    );

    _logger.d(
      'Dispatch WS reconnecting in ${delayMs}ms '
      '(attempt $_reconnectAttempts)',
    );
    _reconnectTimer?.cancel();
    _reconnectTimer = Timer(Duration(milliseconds: delayMs), () {
      _channel?.sink.close();
      _doConnect();
    });
  }

  void dispose() {
    _disposed = true;
    _reconnectTimer?.cancel();
    _channel?.sink.close();
    _eventController.close();
  }
}
