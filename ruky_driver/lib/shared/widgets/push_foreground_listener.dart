import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/router.dart';

/// Push notifications while the app is in use.
///
/// Android shows a push by itself only when the app is in the background;
/// in the foreground FCM hands it to [FirebaseMessaging.onMessage] and
/// nothing appears (that is why chat messages "had no push": the other
/// person usually has the app open). Here:
/// - foreground → a banner on top (title + text); tapping it opens
///   `data.route` (e.g. `/chat/booking/<id>`). Not shown when that screen is
///   already open (the chat refreshes by itself).
/// - tap on a system notification (background or closed app) → `data.route`.
class PushForegroundListener extends ConsumerStatefulWidget {
  const PushForegroundListener({required this.child, super.key});

  final Widget child;

  @override
  ConsumerState<PushForegroundListener> createState() =>
      _PushForegroundListenerState();
}

class _PushForegroundListenerState
    extends ConsumerState<PushForegroundListener> {
  final _subs = <StreamSubscription<RemoteMessage>>[];
  Timer? _hide;
  RemoteMessage? _shown;

  @override
  void initState() {
    super.initState();
    if (Firebase.apps.isEmpty) return; // Firebase not configured in this build
    _subs
      ..add(FirebaseMessaging.onMessage.listen(_onForeground))
      ..add(FirebaseMessaging.onMessageOpenedApp.listen(_open));
    FirebaseMessaging.instance.getInitialMessage().then((m) {
      // Let the router finish the splash redirect first.
      if (m != null) {
        Future<void>.delayed(const Duration(seconds: 2), () => _open(m));
      }
    }).catchError((Object _) {});
  }

  @override
  void dispose() {
    for (final s in _subs) {
      s.cancel();
    }
    _hide?.cancel();
    super.dispose();
  }

  String? _routeOf(RemoteMessage m) {
    final r = m.data['route'];
    return r is String && r.startsWith('/') ? r : null;
  }

  String _currentLocation() {
    try {
      return ref
          .read(routerProvider)
          .routerDelegate
          .currentConfiguration
          .uri
          .toString();
    } catch (_) {
      return '';
    }
  }

  void _onForeground(RemoteMessage m) {
    final title = m.notification?.title ?? '';
    final body = m.notification?.body ?? '';
    if (title.isEmpty && body.isEmpty) return;
    final route = _routeOf(m);
    if (route != null && _currentLocation() == route) return;
    if (!mounted) return;
    setState(() => _shown = m);
    _hide?.cancel();
    _hide = Timer(const Duration(seconds: 6), () {
      if (mounted) setState(() => _shown = null);
    });
  }

  void _open(RemoteMessage m) {
    final route = _routeOf(m);
    if (route == null || !mounted) return;
    if (_currentLocation() == route) return;
    try {
      ref.read(routerProvider).push(route);
    } catch (e) {
      debugPrint('Push route not opened ($route): $e');
    }
  }

  @override
  Widget build(BuildContext context) {
    final m = _shown;
    return Stack(
      children: [
        widget.child,
        if (m != null)
          Positioned(
            top: MediaQuery.of(context).padding.top + 8,
            left: 12,
            right: 12,
            child: _Banner(
              title: m.notification?.title ?? '',
              body: m.notification?.body ?? '',
              onTap: () {
                setState(() => _shown = null);
                _open(m);
              },
              onClose: () => setState(() => _shown = null),
            ),
          ),
      ],
    );
  }
}

class _Banner extends StatelessWidget {
  const _Banner({
    required this.title,
    required this.body,
    required this.onTap,
    required this.onClose,
  });

  final String title;
  final String body;
  final VoidCallback onTap;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Material(
      elevation: 8,
      borderRadius: BorderRadius.circular(16),
      color: scheme.surface,
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 4, 12),
          child: Row(
            children: [
              CircleAvatar(
                backgroundColor: scheme.primary,
                child: const Icon(Icons.notifications_active,
                    color: Colors.white, size: 20),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    if (title.isNotEmpty)
                      Text(
                        title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontWeight: FontWeight.w800),
                      ),
                    if (body.isNotEmpty)
                      Text(body,
                          maxLines: 2, overflow: TextOverflow.ellipsis),
                  ],
                ),
              ),
              IconButton(
                icon: const Icon(Icons.close, size: 18),
                onPressed: onClose,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
