import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../core/constants/app_constants.dart';
import '../../../../core/storage/hive_boxes.dart';
import '../../../../shared/services/geocoding_service.dart';

/// Result returned from the place search page.
class DestinationSearchResult {
  const DestinationSearchResult({
    required this.lat,
    required this.lng,
    required this.address,
  });

  final double lat;
  final double lng;
  final String address;

  Map<String, Object> toJson() => {'lat': lat, 'lng': lng, 'address': address};

  static DestinationSearchResult? fromJson(Object? json) {
    if (json is! Map) return null;
    final lat = json['lat'];
    final lng = json['lng'];
    final address = json['address'];
    if (lat is! num || lng is! num || address is! String) return null;
    return DestinationSearchResult(
      lat: lat.toDouble(),
      lng: lng.toDouble(),
      address: address,
    );
  }
}

/// What the search page is choosing (passed as GoRouter `extra`).
class PlaceSearchArgs {
  const PlaceSearchArgs({required this.forPickup, this.nearLat, this.nearLng});

  /// true = pickup point, false = destination.
  final bool forPickup;

  /// Where the map picker starts (the point being changed, or the pickup).
  final double? nearLat;
  final double? nearLng;
}

/// Arguments for the map picker (GoRouter `extra`).
class MapPickerArgs {
  const MapPickerArgs({required this.title, this.lat, this.lng});

  final String title;
  final double? lat;
  final double? lng;
}

/// Last places the passenger chose (pickup or destination), newest first.
class RecentPlaces {
  const RecentPlaces._();

  static const _key = 'recent_places';
  static const _max = 6;

  static List<DestinationSearchResult> load() {
    try {
      final raw = HiveBoxes.preferences.get(_key);
      if (raw == null) return const [];
      return (jsonDecode(raw) as List)
          .map(DestinationSearchResult.fromJson)
          .whereType<DestinationSearchResult>()
          .toList();
    } on Object {
      return const [];
    }
  }

  static Future<void> add(DestinationSearchResult place) async {
    try {
      final list = [
        place,
        ...load().where((p) => p.address != place.address),
      ].take(_max).map((p) => p.toJson()).toList();
      await HiveBoxes.preferences.put(_key, jsonEncode(list));
    } on Object {
      // Recents are a convenience: ignore storage errors.
    }
  }
}

class DestinationSearchPage extends StatefulWidget {
  const DestinationSearchPage({
    this.args = const PlaceSearchArgs(forPickup: false),
    super.key,
  });

  final PlaceSearchArgs args;

  @override
  State<DestinationSearchPage> createState() => _DestinationSearchPageState();
}

class _DestinationSearchPageState extends State<DestinationSearchPage> {
  final _searchController = TextEditingController();
  final _focusNode = FocusNode();
  Timer? _debounce;
  List<_PlaceResult> _results = [];
  late final List<DestinationSearchResult> _recents = RecentPlaces.load();
  bool _isLoading = false;
  bool _locating = false;
  String? _error;

  bool get _forPickup => widget.args.forPickup;
  Color get _accent => _forPickup ? AppColors.success : AppColors.error;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _focusNode.requestFocus();
    });
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _searchController.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  void _onSearchChanged(String query) {
    setState(() {}); // clear button / hint visibility
    _debounce?.cancel();
    _debounce = Timer(AppConstants.debounceDelay, () {
      if (query.trim().length >= 3) {
        _search(query.trim());
      } else if (mounted) {
        setState(() {
          _results = [];
          _error = null;
        });
      }
    });
  }

  Future<void> _search(String query) async {
    setState(() {
      _isLoading = true;
      _error = null;
    });
    try {
      // OpenStreetMap (Photon, Nominatim as fallback): free, no key; nearest
      // to the pickup / point being changed first.
      final places = await GeocodingService.instance.search(
        query,
        nearLat: widget.args.nearLat,
        nearLng: widget.args.nearLng,
      );
      if (!mounted) return;
      setState(() {
        _results = places
            .map(
              (p) => _PlaceResult(
                name: p.name,
                fullAddress: p.address,
                lng: p.lng,
                lat: p.lat,
              ),
            )
            .toList();
        _isLoading = false;
      });
    } on Exception {
      if (!mounted) return;
      setState(() {
        _error =
            'No se pudo buscar la dirección. Revisa tu conexión e intenta de nuevo.';
        _isLoading = false;
      });
    }
  }

  Future<void> _finish(DestinationSearchResult result) async {
    await RecentPlaces.add(result);
    if (mounted) context.pop(result);
  }

  Future<void> _useCurrentLocation() async {
    setState(() => _locating = true);
    try {
      var permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever) {
        throw Exception('sin permiso');
      }
      final pos = await Geolocator.getCurrentPosition(
        desiredAccuracy: LocationAccuracy.high,
        timeLimit: const Duration(seconds: 10),
      );
      final address = await GeocodingService.instance
              .reverse(pos.latitude, pos.longitude)
              .catchError((_) => null) ??
          'Mi ubicación actual';
      if (!mounted) return;
      context.pop(
        DestinationSearchResult(
          lat: pos.latitude,
          lng: pos.longitude,
          address: address,
        ),
      );
    } on Exception {
      if (!mounted) return;
      setState(() => _locating = false);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'No pudimos obtener tu ubicación. Búscala o elígela en el mapa.',
          ),
        ),
      );
    }
  }

  Future<void> _pickOnMap() async {
    final picked = await context.push<DestinationSearchResult>(
      '/private-ride/map-picker',
      extra: MapPickerArgs(
        title: _forPickup ? 'Punto de recogida' : 'Destino',
        lat: widget.args.nearLat,
        lng: widget.args.nearLng,
      ),
    );
    if (picked == null || !mounted) return;
    await _finish(picked);
  }

  @override
  Widget build(BuildContext context) {
    final query = _searchController.text.trim();
    return Scaffold(
      appBar: AppBar(
        title: Text(_forPickup ? '¿Dónde te recogemos?' : '¿A dónde vas?'),
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
            child: TextField(
              controller: _searchController,
              focusNode: _focusNode,
              onChanged: _onSearchChanged,
              textInputAction: TextInputAction.search,
              onSubmitted: (q) {
                if (q.trim().length >= 3) _search(q.trim());
              },
              decoration: InputDecoration(
                hintText: _forPickup
                    ? 'Calle, barrio o lugar de recogida'
                    : 'Calle, barrio o lugar de destino',
                prefixIcon: Icon(
                  _forPickup ? Icons.trip_origin : Icons.place,
                  color: _accent,
                ),
                suffixIcon: query.isNotEmpty
                    ? IconButton(
                        icon: const Icon(Icons.clear),
                        tooltip: 'Borrar',
                        onPressed: () {
                          _searchController.clear();
                          setState(() {
                            _results = [];
                            _error = null;
                          });
                        },
                      )
                    : null,
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
                contentPadding: const EdgeInsets.symmetric(
                  horizontal: 16,
                  vertical: 14,
                ),
              ),
            ),
          ),
          if (query.isNotEmpty && query.length < 3)
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 2, 20, 0),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text(
                  'Escribe al menos 3 letras para buscar',
                  style: AppTextStyles.bodySmall.copyWith(
                    color: AppColors.grey500,
                  ),
                ),
              ),
            ),
          const SizedBox(height: 4),
          if (_forPickup)
            _OptionTile(
              icon: Icons.my_location,
              color: AppColors.success,
              title: 'Usar mi ubicación actual',
              subtitle: 'Te recogemos donde estás ahora',
              loading: _locating,
              onTap: _locating ? null : _useCurrentLocation,
            ),
          _OptionTile(
            icon: Icons.map_outlined,
            color: AppColors.primary,
            title: 'Elegir en el mapa',
            subtitle: _forPickup
                ? 'Mueve el mapa hasta el punto exacto de recogida'
                : 'Mueve el mapa hasta el punto exacto de destino',
            onTap: _pickOnMap,
          ),
          const Divider(height: 1),
          Expanded(child: _buildResults(query)),
        ],
      ),
    );
  }

  Widget _buildResults(String query) {
    if (_isLoading) {
      return const Center(child: CircularProgressIndicator());
    }
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Text(
            _error!,
            style: AppTextStyles.bodyMedium.copyWith(color: AppColors.error),
            textAlign: TextAlign.center,
          ),
        ),
      );
    }
    if (query.length < 3) {
      if (_recents.isEmpty) {
        return Padding(
          padding: const EdgeInsets.all(32),
          child: Text(
            'Escribe una dirección (p. ej. «Av. Amazonas y Naciones Unidas») '
            'o el nombre de un lugar («Quicentro», «El Ejido»).',
            style: AppTextStyles.bodyMedium.copyWith(color: AppColors.grey500),
            textAlign: TextAlign.center,
          ),
        );
      }
      return ListView(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 16, 4),
            child: Text(
              'Recientes',
              style: AppTextStyles.bodySmall.copyWith(
                color: AppColors.grey500,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
          for (final p in _recents)
            _PlaceTile(
              icon: Icons.history,
              title: p.address.split(',').first,
              subtitle: p.address,
              onTap: () => _finish(p),
            ),
        ],
      );
    }
    if (_results.isEmpty) {
      return Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          children: [
            Text(
              'No encontramos «$query».',
              style: AppTextStyles.bodyMedium,
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 8),
            Text(
              'Prueba con otra forma de escribirlo o elige el punto en el mapa.',
              style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey500),
              textAlign: TextAlign.center,
            ),
          ],
        ),
      );
    }
    return ListView.separated(
      itemCount: _results.length,
      separatorBuilder: (_, __) => const Divider(height: 1, indent: 72),
      itemBuilder: (context, index) {
        final r = _results[index];
        return _PlaceTile(
          icon: Icons.place_outlined,
          title: r.name,
          subtitle: r.fullAddress,
          onTap: () => _finish(
            DestinationSearchResult(
              lat: r.lat,
              lng: r.lng,
              address: r.fullAddress,
            ),
          ),
        );
      },
    );
  }
}

class _OptionTile extends StatelessWidget {
  const _OptionTile({
    required this.icon,
    required this.color,
    required this.title,
    required this.subtitle,
    required this.onTap,
    this.loading = false,
  });

  final IconData icon;
  final Color color;
  final String title;
  final String subtitle;
  final VoidCallback? onTap;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      leading: CircleAvatar(
        backgroundColor: color.withValues(alpha: 0.12),
        child: loading
            ? SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(strokeWidth: 2, color: color),
              )
            : Icon(icon, color: color),
      ),
      title: Text(title, style: AppTextStyles.titleMedium),
      subtitle: Text(
        subtitle,
        style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey500),
      ),
      onTap: onTap,
    );
  }
}

class _PlaceTile extends StatelessWidget {
  const _PlaceTile({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return ListTile(
      leading: CircleAvatar(
        backgroundColor: AppColors.grey100,
        child: Icon(icon, color: AppColors.grey700),
      ),
      title: Text(
        title,
        style: AppTextStyles.titleMedium,
        maxLines: 1,
        overflow: TextOverflow.ellipsis,
      ),
      subtitle: Text(
        subtitle,
        style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey500),
        maxLines: 2,
        overflow: TextOverflow.ellipsis,
      ),
      onTap: onTap,
    );
  }
}

class _PlaceResult {
  const _PlaceResult({
    required this.name,
    required this.fullAddress,
    required this.lat,
    required this.lng,
  });

  final String name;
  final String fullAddress;
  final double lat;
  final double lng;
}
