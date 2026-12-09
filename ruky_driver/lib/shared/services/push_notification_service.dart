import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../features/private_ride_driver/domain/entities/dispatch_offer.dart';

class PushNotificationService {
  PushNotificationService(this._navigatorKey);

  final GlobalKey<NavigatorState> _navigatorKey;

  Future<void> initialize() async {
    final messaging = FirebaseMessaging.instance;

    await messaging.requestPermission(
      alert: true,
      badge: true,
      sound: true,
    );

    // Foreground messages
    FirebaseMessaging.onMessage.listen(_handleForeground);

    // Background tap
    FirebaseMessaging.onMessageOpenedApp.listen(_handleMessageTap);

    // Terminated tap
    final initial = await messaging.getInitialMessage();
    if (initial != null) _handleMessageTap(initial);
  }

  Future<String?> getToken() async {
    return FirebaseMessaging.instance.getToken();
  }

  void _handleForeground(RemoteMessage message) {
    final data = message.data;
    final type = data['type'] as String?;

    // Dispatch offer: navigate directly to the offer screen.
    if (type == 'dispatch.new_offer') {
      _handleDispatchOffer(data);
      return;
    }

    final context = _navigatorKey.currentContext;
    if (context == null) return;

    final title = message.notification?.title ?? '';
    final body = message.notification?.body ?? '';
    final route = data['route'] as String?;

    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: const TextStyle(fontWeight: FontWeight.bold)),
            if (body.isNotEmpty) Text(body),
          ],
        ),
        action: route != null
            ? SnackBarAction(
                label: 'Ver',
                onPressed: () => _navigateTo(route, data),
              )
            : null,
        duration: const Duration(seconds: 5),
      ),
    );
  }

  void _handleMessageTap(RemoteMessage message) {
    final data = message.data;
    final type = data['type'] as String?;

    // Dispatch offer: navigate directly to the offer screen.
    if (type == 'dispatch.new_offer') {
      _handleDispatchOffer(data);
      return;
    }

    final route = data['route'] as String?;
    if (route != null) {
      _navigateTo(route, data);
    }
  }

  /// Parse a dispatch offer from push payload and navigate to the offer page.
  void _handleDispatchOffer(Map<String, dynamic> data) {
    final context = _navigatorKey.currentContext;
    if (context == null) return;

    try {
      // FCM data payloads are flat string maps; fromJson accepts both the
      // snake_case keys dispatch-service publishes and legacy camelCase ones.
      final offer = DispatchOffer.fromJson(data);

      context.push(
        '/private-ride/${offer.offerId}',
        extra: offer,
      );
    } catch (e) {
      // If parsing fails, log but don't crash.
      debugPrint('Failed to parse dispatch offer from push: $e');
    }
  }

  void _navigateTo(String route, Map<String, dynamic> data) {
    final context = _navigatorKey.currentContext;
    if (context == null) return;

    // Driver-specific deep links
    switch (route) {
      case 'trip_execution':
        final tripId = data['tripInstanceId'] as String?;
        if (tripId != null) context.go('/trip/$tripId');
      case 'private_ride':
        final requestId = data['requestId'] as String?;
        if (requestId != null) {
          context.go('/private-ride/trip/$requestId');
        }
      case 'earnings':
        context.go('/earnings');
      case 'documents':
        context.go('/documents');
      default:
        context.go('/home');
    }
  }
}
