import 'dart:async';
import 'dart:convert';
import 'dart:ui';

import 'package:dio/dio.dart';
import 'package:flutter_background_service/flutter_background_service.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:geolocator/geolocator.dart';

import '../../core/config/env.dart';
import '../../core/config/server_config.dart';
import '../../core/network/trusted_roots.dart';
import '../../core/storage/secure_storage.dart';

// Entry points are invoked from native code by flutter_background_service:
// the class must be kept too, not only its static callbacks.
@pragma('vm:entry-point')
class BackgroundGpsService {
  static final _service = FlutterBackgroundService();

  /// Ping config persisted on the device. `invoke('setConfig')` right after
  /// `startService()` is lost on real phones (the background isolate is not
  /// listening yet): the service then had no driverId and never sent a ping,
  /// so the driver looked online but never appeared in the dispatch search.
  static const _configKey = 'gps_service_config';
  static const _storage = FlutterSecureStorage();

  static Future<void> _saveConfig(Map<String, dynamic> config) =>
      _storage.write(key: _configKey, value: jsonEncode(config));

  static Future<Map<String, dynamic>?> _loadConfig() async {
    try {
      final raw = await _storage.read(key: _configKey);
      if (raw == null) return null;
      return jsonDecode(raw) as Map<String, dynamic>;
    } catch (_) {
      return null;
    }
  }

  static Future<void> initialize() async {
    await _service.configure(
      androidConfiguration: AndroidConfiguration(
        onStart: _onStart,
        isForegroundMode: true,
        autoStart: false,
        foregroundServiceNotificationId: 888,
        initialNotificationTitle: 'Ruky Conductor',
        initialNotificationContent: 'Enviando ubicación...',
        foregroundServiceTypes: [AndroidForegroundType.location],
      ),
      iosConfiguration: IosConfiguration(
        autoStart: false,
        onForeground: _onStart,
        onBackground: _onIosBackground,
      ),
    );
  }

  /// Android 14+ only lets a location foreground service start with the
  /// location permission granted.
  static Future<bool> hasLocationPermission() async {
    final permission = await Geolocator.checkPermission();
    return permission == LocationPermission.always ||
        permission == LocationPermission.whileInUse;
  }

  /// Stops a service left running (e.g. from a previous session) when the
  /// location permission is missing, instead of letting it fail in a loop.
  static Future<void> stopIfNotAllowed() async {
    if (await _service.isRunning() && !await hasLocationPermission()) {
      _service.invoke('stop');
    }
  }

  /// Starts sending GPS pings. Returns false (and does nothing) without the
  /// location permission.
  static Future<bool> start({
    required String driverId,
    String? tripInstanceId,
    String? categoryId,
    String? vehiclePlate,
  }) async {
    if (!await hasLocationPermission()) return false;
    final config = {
      'driverId': driverId,
      'tripInstanceId': tripInstanceId,
      'categoryId': categoryId,
      'vehiclePlate': vehiclePlate,
    };
    // Persist first: the service reads it when it starts (see _configKey).
    await _saveConfig(config);
    await _service.startService();
    _service.invoke('setConfig', config);
    return true;
  }

  /// The driver is online on the server but the service is not running (app
  /// restarted, process killed): start it again so pings keep flowing and
  /// location-service does not take them offline after 60 s.
  static Future<bool> ensureRunning({
    required String driverId,
    String? categoryId,
    String? vehiclePlate,
  }) async {
    if (await _service.isRunning()) {
      // A service started by an older build may be running without config.
      final config = {
        'driverId': driverId,
        'categoryId': categoryId,
        'vehiclePlate': vehiclePlate,
      };
      final saved = await _loadConfig();
      if (saved != null) config['tripInstanceId'] = saved['tripInstanceId'];
      await _saveConfig(config);
      _service.invoke('setConfig', config);
      return true;
    }
    return start(
      driverId: driverId,
      categoryId: categoryId,
      vehiclePlate: vehiclePlate,
    );
  }

  static Future<void> updateTrip({String? tripInstanceId}) async {
    final saved = await _loadConfig();
    if (saved != null) {
      await _saveConfig({...saved, 'tripInstanceId': tripInstanceId});
    }
    _service.invoke('updateTrip', {'tripInstanceId': tripInstanceId});
  }

  static Future<void> stop() async {
    _service.invoke('stop');
    await _storage.delete(key: _configKey);
  }

  /// The server would not take the driver back online (blocked account,
  /// pico y placa, expired documents…): the service stopped itself.
  /// Event: `{message}`.
  static Stream<Map<String, dynamic>?> get forcedOffline =>
      _service.on('forcedOffline');

  @pragma('vm:entry-point')
  static Future<void> _onStart(ServiceInstance service) async {
    DartPluginRegistrant.ensureInitialized();
    trustLetsEncryptRoots(); // separate isolate: own TLS context
    // Separate isolate: load the server address chosen on the device.
    await ServerConfig.load();

    String? driverId;
    String? tripInstanceId;
    String? categoryId;
    String? vehiclePlate;

    final dio = Dio(BaseOptions(
      baseUrl: Env.apiBaseUrl,
      connectTimeout: const Duration(seconds: 5),
      receiveTimeout: const Duration(seconds: 5),
    ));
    // The background isolate has no Riverpod container: read the token straight
    // from secure storage on every ping, so a refresh done by the foreground
    // app's auth interceptor is picked up automatically.
    final tokens = TokenStorage(const FlutterSecureStorage());

    void applyConfig(Map<String, dynamic>? config) {
      if (config == null) return;
      driverId = config['driverId'] as String?;
      tripInstanceId = config['tripInstanceId'] as String?;
      categoryId = config['categoryId'] as String?;
      vehiclePlate = config['vehiclePlate'] as String?;
    }

    service.on('setConfig').listen(applyConfig);
    // The setConfig sent with startService() usually arrives before this
    // isolate listens: start from the persisted config.
    applyConfig(await _loadConfig());

    service.on('updateTrip').listen((event) {
      tripInstanceId = event?['tripInstanceId'] as String?;
    });

    service.on('stop').listen((_) {
      service.stopSelf();
    });

    // location-service takes a driver offline after 60 s without pings (GPS
    // gap, phone asleep, app just opened); the app still showed "En línea"
    // and its pings were dropped (DRIVER_NOT_AVAILABLE): no ride offers.
    // While this service runs the driver wants to be online, so go back
    // online (at most every 30 s). A 403 (blocked, pico y placa, documents)
    // means they can't: stop and tell the foreground.
    DateTime? lastReconnect;
    Future<void> reconnect(String token) async {
      final now = DateTime.now();
      if (lastReconnect != null &&
          now.difference(lastReconnect!) < const Duration(seconds: 30)) {
        return;
      }
      lastReconnect = now;
      try {
        await dio.post<void>(
          '/api/v1/drivers/me/online',
          options: Options(headers: {'Authorization': 'Bearer $token'}),
        );
      } on DioException catch (e) {
        if (e.response?.statusCode == 403) {
          final data = e.response?.data;
          final message = data is Map && data['detail'] is String
              ? data['detail'] as String
              : 'No puedes estar en línea en este momento.';
          service.invoke('forcedOffline', {'message': message});
          await _storage.delete(key: _configKey);
          service.stopSelf();
        }
      }
    }

    Timer.periodic(
      Duration(seconds: Env.gpsIntervalSeconds),
      (_) async {
        if (driverId == null) applyConfig(await _loadConfig());
        if (driverId == null) return;

        try {
          // No fresh fix (parked, indoors, emulator without a new fix): send
          // the last known position so the driver is not taken offline.
          Position? position;
          try {
            position = await Geolocator.getCurrentPosition(
              desiredAccuracy: LocationAccuracy.high,
              timeLimit: const Duration(seconds: 10),
            );
          } on Exception {
            position = await Geolocator.getLastKnownPosition();
          }
          if (position == null) return;

          var accessToken = await tokens.getAccessToken();
          if (accessToken == null) return; // logged out: nothing to report

          // Private rides are tracked as 'private-{requestId}' by the trip page.
          final trip = tripInstanceId;
          final isPrivate = trip != null && trip.startsWith('private-');

          final payload = <String, dynamic>{
            'lat': position.latitude,
            'lng': position.longitude,
            'heading': position.heading,
            'speed': position.speed,
            'accuracy': position.accuracy,
            if (trip != null && !isPrivate) 'tripInstanceId': trip,
            if (isPrivate)
              'dispatchRequestId': trip.substring('private-'.length),
            if (categoryId != null) 'categoryId': categoryId,
            if (vehiclePlate != null) 'vehiclePlate': vehiclePlate,
          };

          Future<Response<Map<String, dynamic>>> send(String token) =>
              dio.post<Map<String, dynamic>>(
                '/api/v1/locations/ping',
                options: Options(headers: {'Authorization': 'Bearer $token'}),
                data: payload,
              );

          Response<Map<String, dynamic>> res;
          try {
            res = await send(accessToken);
          } on DioException catch (e) {
            // Access tokens last 15 min and the foreground app may be idle:
            // refresh here so tracking keeps working in the background.
            if (e.response?.statusCode != 401) rethrow;
            accessToken = await _refreshTokens(dio, tokens);
            if (accessToken == null) return;
            res = await send(accessToken);
          }
          final body = res.data;
          if (body?['indexed'] == false &&
              body?['reason'] == 'DRIVER_NOT_AVAILABLE') {
            await reconnect(accessToken);
          }

          // Broadcast location to foreground
          service.invoke('locationUpdate', {
            'lat': position.latitude,
            'lng': position.longitude,
            'heading': position.heading,
            'speed': position.speed,
          });
        } catch (_) {
          // Silent fail — next ping will retry
        }
      },
    );
  }

  /// Renews the token pair with auth-service; returns the new access token,
  /// or null (and clears storage) when the session can't be renewed.
  static Future<String?> _refreshTokens(Dio dio, TokenStorage tokens) async {
    final refreshToken = await tokens.getRefreshToken();
    if (refreshToken == null) return null;
    try {
      final res = await dio.post<Map<String, dynamic>>(
        '/api/v1/auth/refresh',
        data: {'refreshToken': refreshToken},
      );
      final body = res.data;
      final access = (body?['access_token'] ?? body?['accessToken']) as String?;
      final refresh =
          (body?['refresh_token'] ?? body?['refreshToken']) as String?;
      if (access == null || refresh == null) return null;
      await tokens.saveTokens(accessToken: access, refreshToken: refresh);
      return access;
    } on DioException catch (e) {
      // Only an explicit rejection ends the session; network errors just skip a ping.
      if (e.response?.statusCode == 401) await tokens.clearTokens();
      return null;
    }
  }

  @pragma('vm:entry-point')
  static Future<bool> _onIosBackground(ServiceInstance service) async {
    DartPluginRegistrant.ensureInitialized();
    return true;
  }
}
