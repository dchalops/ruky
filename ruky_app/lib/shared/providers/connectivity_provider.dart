import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

final connectivityProvider =
    StateNotifierProvider<ConnectivityNotifier, ConnectivityState>((ref) {
  return ConnectivityNotifier();
});

enum ConnectivityState { online, offline }

class ConnectivityNotifier extends StateNotifier<ConnectivityState> {
  ConnectivityNotifier() : super(ConnectivityState.online) {
    _subscription = Connectivity().onConnectivityChanged.listen(_update);
    _checkInitial();
  }

  StreamSubscription<List<ConnectivityResult>>? _subscription;

  Future<void> _checkInitial() async {
    final result = await Connectivity().checkConnectivity();
    _update(result);
  }

  void _update(List<ConnectivityResult> results) {
    if (results.contains(ConnectivityResult.none) || results.isEmpty) {
      state = ConnectivityState.offline;
    } else {
      state = ConnectivityState.online;
    }
  }

  @override
  void dispose() {
    _subscription?.cancel();
    super.dispose();
  }
}
