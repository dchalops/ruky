import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:logger/logger.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

import '../../../../core/config/env.dart';
import '../../../../core/constants/app_constants.dart';
import '../../domain/entities/tracking_event.dart';

/// Live position of the driver of a shared-route trip: location-service
/// broadcasts the pings to the room of the **trip instance** (not the
/// booking). The token is read again on every (re)connection, so an expired
/// one is replaced by the refreshed one.
class TrackingWsDatasource {
  TrackingWsDatasource({
    required String tripInstanceId,
    required Future<String?> Function() token,
  })  : _tripInstanceId = tripInstanceId,
        _token = token;

  final String _tripInstanceId;
  final Future<String?> Function() _token;
  final _logger = Logger();

  WebSocketChannel? _channel;
  final _eventController = StreamController<TrackingEvent>.broadcast();
  Timer? _reconnectTimer;
  int _reconnectAttempts = 0;
  bool _disposed = false;

  Stream<TrackingEvent> get events => _eventController.stream;

  void connect() {
    if (_disposed) return;
    _doConnect();
  }

  Future<void> _doConnect() async {
    final token = await _token();
    if (_disposed) return;
    if (token == null) {
      _scheduleReconnect();
      return;
    }
    final uri = Uri.parse(
      '${Env.wsBaseUrl}/ws/locations/trip/$_tripInstanceId?token=$token',
    );

    _logger.d('WS connecting to trip $_tripInstanceId');
    _channel = WebSocketChannel.connect(uri);

    _channel!.stream.listen(
      (data) {
        _reconnectAttempts = 0;
        try {
          final json = jsonDecode(data as String) as Map<String, dynamic>;
          final event = TrackingEvent.fromJson(json);
          _eventController.add(event);
        } on Exception catch (e) {
          _logger.e('WS parse error: $e');
        }
      },
      onDone: () {
        _logger.w('WS closed');
        _scheduleReconnect();
      },
      onError: (Object error) {
        _logger.e('WS error: $error');
        _scheduleReconnect();
      },
    );
  }

  void _scheduleReconnect() {
    if (_disposed) return;
    _reconnectAttempts++;

    // Exponential backoff: min(base * 2^attempts, max)
    final delayMs = min(
      AppConstants.wsReconnectBaseDelay.inMilliseconds *
          (1 << _reconnectAttempts),
      AppConstants.wsReconnectMaxDelay.inMilliseconds,
    );

    _logger.d('WS reconnecting in ${delayMs}ms (attempt $_reconnectAttempts)');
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
