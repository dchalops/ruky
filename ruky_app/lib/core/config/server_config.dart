import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'env.dart';

/// Persists the server address chosen on the device (long-press the logo on
/// the login screen). Empty = the address compiled into this build.
class ServerConfig {
  const ServerConfig._();

  static const _key = 'server_url_override';
  static const _storage = FlutterSecureStorage();

  /// Call before the first request (main, and the driver's GPS isolate).
  static Future<void> load() async {
    try {
      if (Env.serverLocked) {
        // Production build: always the compiled server. A leftover test
        // address (tunnel, typo) used to break the app on that phone.
        await _storage.delete(key: _key);
        Env.setRuntimeBaseUrl(null);
        return;
      }
      Env.setRuntimeBaseUrl(await _storage.read(key: _key));
    } catch (_) {
      // Unreadable storage: keep the compiled address.
    }
  }

  static Future<void> save(String? url) async {
    final clean = Env.normalizeBaseUrl(url);
    if (clean == null) {
      await _storage.delete(key: _key);
    } else {
      await _storage.write(key: _key, value: clean);
    }
    Env.setRuntimeBaseUrl(clean);
  }
}
