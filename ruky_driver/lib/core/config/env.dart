class Env {
  Env._();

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
  static const buildBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://api.ruky.kuntur.tech',
  );

  static const mapboxAccessToken = String.fromEnvironment(
    'MAPBOX_ACCESS_TOKEN',
    defaultValue: '',
  );

  static const privateRideEnabled = bool.fromEnvironment(
    'PRIVATE_RIDE_ENABLED',
    defaultValue: false,
  );

  static const gpsIntervalSeconds = int.fromEnvironment(
    'GPS_INTERVAL_SECONDS',
    defaultValue: 5,
  );
}
