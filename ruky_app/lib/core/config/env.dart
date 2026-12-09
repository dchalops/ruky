enum Flavor { dev, staging, prod }

class Env {
  const Env._();

  static const _flavor = String.fromEnvironment('FLAVOR', defaultValue: 'dev');

  static Flavor get flavor {
    switch (_flavor) {
      case 'prod':
        return Flavor.prod;
      case 'staging':
        return Flavor.staging;
      default:
        return Flavor.dev;
    }
  }

  /// --dart-define=API_BASE_URL=https://api.<servidor> overrides the flavor
  /// URL (test builds against the Oracle server).
  static const _apiBaseUrlOverride = String.fromEnvironment('API_BASE_URL');

  /// Address chosen on the device (hidden setting on the login screen); wins
  /// over the compiled one so a test build can follow a tunnel whose URL
  /// changes without rebuilding the APK. See [ServerConfig].
  static String? _runtimeBaseUrl;

  static void setRuntimeBaseUrl(String? url) =>
      _runtimeBaseUrl = normalizeBaseUrl(url);

  /// `https://host[:port]` without a trailing slash, or null when empty or
  /// invalid. A bare host gets `https://`.
  static String? normalizeBaseUrl(String? url) {
    var v = (url ?? '').trim();
    if (v.isEmpty) return null;
    if (!v.startsWith('http://') && !v.startsWith('https://')) v = 'https://$v';
    while (v.endsWith('/')) {
      v = v.substring(0, v.length - 1);
    }
    final uri = Uri.tryParse(v);
    if (uri == null ||
        uri.host.isEmpty ||
        !uri.host.contains('.') && uri.host != 'localhost') {
      return null;
    }
    // Only the server (scheme + host + port): a saved address with a path
    // ("…/api", "…/api/v1") doubled every request path and Kong answered
    // "no Route matched with those values" on that phone.
    return uri.hasPort
        ? '${uri.scheme}://${uri.host}:${uri.port}'
        : '${uri.scheme}://${uri.host}';
  }

  static String get apiBaseUrl => _runtimeBaseUrl ?? buildBaseUrl;

  /// Production builds use only the compiled server (no hidden override).
  static bool get serverLocked => buildBaseUrl.startsWith('https://api.ruky.kuntur.tech');

  /// Address compiled into this build.
  static String get buildBaseUrl {
    if (_apiBaseUrlOverride.isNotEmpty) return _apiBaseUrlOverride;
    switch (flavor) {
      case Flavor.prod:
        return 'https://api.ruky.kuntur.tech';
      case Flavor.staging:
        return 'https://staging-api.ruky.app';
      case Flavor.dev:
        return 'http://localhost:8000';
    }
  }

  /// Files the backend returns as relative paths (vehicle photos, avatars)
  /// are served through the API gateway.
  static String resolveUrl(String url) {
    if (url.startsWith('http://') || url.startsWith('https://')) return url;
    return '$apiBaseUrl${url.startsWith('/') ? '' : '/'}$url';
  }

  /// Same host as the API (http → ws, https → wss).
  static String get wsBaseUrl => apiBaseUrl.replaceFirst(RegExp('^http'), 'ws');

  static String get mapboxAccessToken =>
      const String.fromEnvironment('MAPBOX_ACCESS_TOKEN');

  static bool get privateRideEnabled =>
      const bool.fromEnvironment('PRIVATE_RIDE_ENABLED');
}
