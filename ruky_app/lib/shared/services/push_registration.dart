import 'dart:async';

import 'package:dio/dio.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/di/providers.dart';

/// Registers this phone's FCM token with notification-service
/// (`POST /api/v1/notifications/me/devices`) so push notifications reach it
/// even with the app closed. Watched by the signed-in shell: runs once per
/// session; [unregisterPushToken] (logout) removes the token and resets it.
final pushSyncProvider = FutureProvider<void>((ref) async {
  if (Firebase.apps.isEmpty) return; // Firebase not configured in this build
  final dio = ref.read(dioProvider);
  try {
    final messaging = FirebaseMessaging.instance;
    await messaging.requestPermission(); // Android 13+ notification permission
    final token = await messaging.getToken();
    if (token != null) await _send(dio, token);
    await _refreshSub?.cancel();
    _refreshSub = messaging.onTokenRefresh.listen((t) {
      _send(dio, t).catchError((Object e) {
        debugPrint('Push token refresh not registered: $e');
      });
    });
  } catch (e) {
    // Push is best effort: the in-app notification list still works.
    debugPrint('Push registration failed: $e');
  }
});

StreamSubscription<String>? _refreshSub;
String? _registeredToken;

Future<void> _send(Dio dio, String token) async {
  await dio.post<void>(
    '/api/v1/notifications/me/devices',
    data: {'token': token, 'platform': 'ANDROID'},
  );
  _registeredToken = token;
}

/// Call before clearing the session tokens: this phone stops receiving the
/// account's pushes (another person may sign in on it next).
/// `unregisterPushToken(ref.read(dioProvider), ref.invalidate)`.
Future<void> unregisterPushToken(
  Dio dio,
  void Function(ProviderOrFamily provider) invalidate,
) async {
  await _refreshSub?.cancel();
  _refreshSub = null;
  try {
    var token = _registeredToken;
    if (token == null && Firebase.apps.isNotEmpty) {
      token = await FirebaseMessaging.instance.getToken();
    }
    if (token != null) {
      await dio.delete<void>(
        '/api/v1/notifications/me/devices/${Uri.encodeComponent(token)}',
      );
    }
  } catch (e) {
    debugPrint('Push token not removed: $e');
  }
  _registeredToken = null;
  invalidate(pushSyncProvider);
}
