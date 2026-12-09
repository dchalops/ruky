import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../../app/di/providers.dart';
import '../../../../app/router.dart';
import '../../../auth_driver/presentation/providers/auth_driver_provider.dart';

/// Shows on-demand ride offers as soon as they exist, on any screen: polls
/// `GET /dispatch/offers/me` every few seconds (offers only exist for online
/// drivers; push notifications are a bonus, not a requirement) and opens the
/// offer screen (accept / reject with countdown).
class IncomingOfferListener extends ConsumerStatefulWidget {
  const IncomingOfferListener({required this.child, super.key});

  final Widget child;

  @override
  ConsumerState<IncomingOfferListener> createState() =>
      _IncomingOfferListenerState();
}

class _IncomingOfferListenerState extends ConsumerState<IncomingOfferListener>
    with WidgetsBindingObserver {
  static const _interval = Duration(seconds: 3);

  Timer? _timer;
  bool _polling = false;
  bool _foreground = true;
  // offerId → when it was opened (do not re-open it while its page loads).
  final _openedAt = <String, DateTime>{};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _timer = Timer.periodic(_interval, (_) => _poll());
    WidgetsBinding.instance.addPostFrameCallback((_) => _poll());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _timer?.cancel();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    _foreground = state == AppLifecycleState.resumed;
    if (_foreground) _poll();
  }

  static const _signedOutPaths = {'/', '/login', '/face', '/pending-kyc'};

  Future<void> _poll() async {
    if (_polling || !_foreground || !mounted) return;
    final router = ref.read(routerProvider);
    String location() => router.routerDelegate.currentConfiguration.uri.path;
    // Signed out (login, face, splash) or no session: nothing to poll. Checked
    // before reading the profile: reading the auto-dispose profile provider
    // fetched GET /drivers/me every 3 s, even on the login screen (401 loop).
    if (_signedOutPaths.contains(location())) return;
    if (!await ref.read(tokenStorageProvider).hasTokens()) return;
    if (!mounted) return;
    final driver = ref.read(currentDriverProvider).valueOrNull;
    if (driver == null || !driver.accessEnabled) return;
    _polling = true;
    try {
      final offers =
          await ref.read(dispatchDriverDatasourceProvider).myOffers();
      if (!mounted) return;
      // Already answering an offer or running a private ride.
      if (location().startsWith('/private-ride/')) return;
      // A still pending offer opens again if its screen was closed or lost
      // (only rejecting or the timeout removes it).
      final now = DateTime.now();
      for (final offer in offers) {
        final opened = _openedAt[offer.offerId];
        if (opened != null &&
            now.difference(opened) < const Duration(seconds: 6)) {
          continue;
        }
        _openedAt[offer.offerId] = now;
        router.push('/private-ride/${offer.offerId}', extra: offer);
        break;
      }
    } on Exception {
      // Network hiccup: try again on the next tick.
    } finally {
      _polling = false;
    }
  }

  @override
  Widget build(BuildContext context) => widget.child;
}
