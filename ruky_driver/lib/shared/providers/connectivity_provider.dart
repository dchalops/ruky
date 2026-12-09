import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final connectivityProvider =
    StateNotifierProvider<ConnectivityNotifier, bool>((ref) {
  return ConnectivityNotifier();
});

class ConnectivityNotifier extends StateNotifier<bool> {
  ConnectivityNotifier() : super(true) {
    _subscription = Connectivity()
        .onConnectivityChanged
        .listen((List<ConnectivityResult> results) {
      state = results.any((r) => r != ConnectivityResult.none);
    });
  }

  late final StreamSubscription<List<ConnectivityResult>> _subscription;

  @override
  void dispose() {
    _subscription.cancel();
    super.dispose();
  }
}
