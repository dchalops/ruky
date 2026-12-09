import 'package:dio/dio.dart';

/// A place found by address search or reverse geocoding.
class GeoPlace {
  const GeoPlace({
    required this.name,
    required this.address,
    required this.lat,
    required this.lng,
  });

  final String name;
  final String address;
  final double lat;
  final double lng;
}

/// Free geocoding over OpenStreetMap data, no API key.
///
/// - Search: **Photon** (photon.komoot.io), built for search-as-you-type: it
///   finds half-typed words ("quicen", "mitad del mund"), shops and places
///   where Nominatim returns nothing. Results are limited to greater Quito and
///   ranked by distance to [search]'s `nearLat/nearLng` (pickup or the user).
///   Nominatim is the fallback when Photon fails or finds nothing.
/// - Reverse: Nominatim.
///
/// Both are volunteer-run public servers (fair use: identify the app, debounce
/// typing, no bulk queries). Heavy production traffic should move to a
/// self-hosted Photon/Nominatim or a paid provider.
class GeocodingService {
  GeocodingService._();

  static final GeocodingService instance = GeocodingService._();

  static const _base = 'https://nominatim.openstreetmap.org';
  static const _photon = 'https://photon.komoot.io/api/';

  // Greater Quito (lon_min, lat_max, lon_max, lat_min) to bias results.
  static const _quitoViewbox = '-78.75,0.10,-78.25,-0.45';
  // Same area for Photon (min_lon, min_lat, max_lon, max_lat).
  static const _quitoBbox = '-78.75,-0.45,-78.25,0.10';
  static const _quitoCenter = (lat: -0.1807, lng: -78.4678);

  final Dio _dio = Dio(
    BaseOptions(
      connectTimeout: const Duration(seconds: 8),
      receiveTimeout: const Duration(seconds: 8),
      headers: {'User-Agent': 'Ruky/1.0 (ec.ruky.ruky_app)'},
    ),
  );

  /// Forward search ("Quicentro", "hospital metrop", "Av. Amazonas").
  Future<List<GeoPlace>> search(
    String query, {
    int limit = 10,
    double? nearLat,
    double? nearLng,
  }) async {
    List<GeoPlace> places = const [];
    Object? photonError;
    try {
      places = await _searchPhoton(query, limit, nearLat, nearLng);
    } on Exception catch (e) {
      photonError = e;
    }
    if (places.isNotEmpty) return places;
    try {
      return await _searchNominatim(query, limit);
    } on Exception {
      if (photonError != null) rethrow;
      return const [];
    }
  }

  Future<List<GeoPlace>> _searchPhoton(
    String query,
    int limit,
    double? nearLat,
    double? nearLng,
  ) async {
    final response = await _dio.get<Map<String, dynamic>>(
      _photon,
      queryParameters: {
        'q': query,
        'limit': limit + 5, // room for the duplicates dropped below
        'bbox': _quitoBbox,
        'lat': nearLat ?? _quitoCenter.lat,
        'lon': nearLng ?? _quitoCenter.lng,
      },
    );
    final features = (response.data?['features'] as List<dynamic>?) ?? const [];
    final out = <GeoPlace>[];
    for (final f in features.whereType<Map<String, dynamic>>()) {
      final coords = (f['geometry'] as Map<String, dynamic>?)?['coordinates'];
      final props = f['properties'] as Map<String, dynamic>? ?? const {};
      if (coords is! List || coords.length < 2) continue;
      final lng = (coords[0] as num).toDouble();
      final lat = (coords[1] as num).toDouble();

      String? str(String k) {
        final v = (props[k] as String?)?.trim();
        return v == null || v.isEmpty ? null : v;
      }

      final street = [str('street'), str('housenumber')].whereType<String>().join(' ');
      final name = str('name') ?? (street.isNotEmpty ? street : null);
      if (name == null) continue;
      final area = str('district') ?? str('locality') ?? str('suburb');
      final city = str('city') ?? str('county');
      final address = <String>{
        if (street.isNotEmpty && street != name) street,
        if (area != null && area != name) area,
        if (city != null && city != name) city,
      }.join(', ');

      // Same name within ~150 m (one shop mapped as node + building): keep one.
      final dup = out.any((p) =>
          p.name.toLowerCase() == name.toLowerCase() &&
          (p.lat - lat).abs() < 0.0015 &&
          (p.lng - lng).abs() < 0.0015);
      if (dup) continue;
      out.add(GeoPlace(name: name, address: address, lat: lat, lng: lng));
      if (out.length >= limit) break;
    }
    return out;
  }

  Future<List<GeoPlace>> _searchNominatim(String query, int limit) async {
    final response = await _dio.get<List<dynamic>>(
      '$_base/search',
      queryParameters: {
        'q': query,
        'format': 'jsonv2',
        'countrycodes': 'ec',
        'accept-language': 'es',
        'viewbox': _quitoViewbox,
        'limit': limit,
        'addressdetails': 0,
      },
    );
    return (response.data ?? const [])
        .whereType<Map<String, dynamic>>()
        .map((p) {
          final display = p['display_name'] as String? ?? '';
          final name = (p['name'] as String?)?.trim();
          return GeoPlace(
            name: name != null && name.isNotEmpty ? name : _shorten(display, 1),
            address: _shorten(display, 4),
            lat: double.tryParse('${p['lat']}') ?? 0,
            lng: double.tryParse('${p['lon']}') ?? 0,
          );
        })
        .where((p) => p.lat != 0 && p.lng != 0)
        .toList();
  }

  /// Reverse geocoding: a short readable address for a point, or null.
  Future<String?> reverse(double lat, double lng) async {
    final response = await _dio.get<Map<String, dynamic>>(
      '$_base/reverse',
      queryParameters: {
        'lat': lat,
        'lon': lng,
        'format': 'jsonv2',
        'accept-language': 'es',
        'zoom': 18,
      },
    );
    final display = response.data?['display_name'] as String?;
    if (display == null || display.isEmpty) return null;
    return _shorten(display, 3);
  }

  /// "Av. Amazonas, La Carolina, Quito, Pichincha, 170135, Ecuador" → first parts.
  static String _shorten(String displayName, int parts) {
    final pieces = displayName
        .split(',')
        .map((s) => s.trim())
        .where((s) => s.isNotEmpty && !RegExp(r'^\d{5,6}$').hasMatch(s) && s != 'Ecuador')
        .toList();
    return pieces.take(parts).join(', ');
  }
}
