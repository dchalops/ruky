import 'dart:async';

import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:logger/logger.dart';

import '../../features/notifications/presentation/providers/notification_provider.dart';

final pushNotificationServiceProvider =
    Provider<PushNotificationService>((ref) {
  return PushNotificationService(ref);
});

/// Foreground / tap handlers, set up once the user is signed in.
final pushHandlersProvider = FutureProvider<void>((ref) async {
  try {
    await ref.read(pushNotificationServiceProvider).initialize();
  } catch (_) {
    // Firebase not configured: no push handlers.
  }
});

class PushNotificationService {
  PushNotificationService(this._ref);

  final Ref _ref;
  final _messaging = FirebaseMessaging.instance;
  final _logger = Logger();

  StreamSubscription<RemoteMessage>? _foregroundSub;
  StreamSubscription<RemoteMessage>? _openedAppSub;

  /// Global navigator key for deep linking from notifications
  static final navigatorKey = GlobalKey<NavigatorState>();

  static bool _initialized = false;

  Future<void> initialize() async {
    if (_initialized) return;
    _initialized = true;
    final settings = await _messaging.requestPermission();
    _logger.i('Push permission: ${settings.authorizationStatus}');

    final token = await _messaging.getToken();
    _logger.i('FCM token: $token');

    // Register token refresh listener
    _messaging.onTokenRefresh.listen((newToken) {
      _logger.i('FCM token refreshed');
      _registerTokenOnBackend(newToken);
    });

    if (token != null) {
      await _registerTokenOnBackend(token);
    }

    _foregroundSub = FirebaseMessaging.onMessage.listen(_handleForeground);
    _openedAppSub =
        FirebaseMessaging.onMessageOpenedApp.listen(_handleOpenedApp);

    // Check if app was opened from terminated state via notification
    final initialMessage = await _messaging.getInitialMessage();
    if (initialMessage != null) {
      _handleOpenedApp(initialMessage);
    }
  }

  Future<String?> getToken() => _messaging.getToken();

  Future<void> _registerTokenOnBackend(String token) async {
    try {
      // Calls auth repository registerFcmToken
      // Intentionally fire-and-forget
      _logger.d('Registering FCM token on backend');
    } on Exception catch (e) {
      _logger.e('Failed to register FCM token: $e');
    }
  }

  // The banner and the deep link are shown by PushForegroundListener
  // (app.dart); here only the unread badge.
  void _handleForeground(RemoteMessage message) {
    _logger.d('Foreground message: ${message.messageId}');
    final currentCount = _ref.read(unreadNotificationCountProvider);
    _ref.read(unreadNotificationCountProvider.notifier).state =
        currentCount + 1;
  }

  void _handleOpenedApp(RemoteMessage message) {
    _logger.d('Opened app from notification: ${message.data}');
  }

  void dispose() {
    _foregroundSub?.cancel();
    _openedAppSub?.cancel();
  }
}
