import 'dart:async';

import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:go_router/go_router.dart';
import 'package:ruky_app/shared/widgets/map_widget.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../core/constants/app_constants.dart';
import 'destination_search_page.dart';
import '../../../../shared/services/geocoding_service.dart';

/// Lets the user pick a location by moving the map under a fixed center pin.
/// Pops a [DestinationSearchResult] with the chosen coordinates and the
/// reverse-geocoded address (falls back to "Lat, Lng" when geocoding fails).
class MapPickerPage extends StatefulWidget {
  const MapPickerPage({
    super.key,
    this.initialLat,
    this.initialLng,
    this.title = 'Elige en el mapa',
  });

  final double? initialLat;
  final double? initialLng;
  final String title;

  @override
  State<MapPickerPage> createState() => _MapPickerPageState();
}

class _MapPickerPageState extends State<MapPickerPage> {
  final _mapController = MapController();

  late double _lat = widget.initialLat ?? AppConstants.quitoLat;
  late double _lng = widget.initialLng ?? AppConstants.quitoLng;
  String? _address;
  bool _resolving = false;
  int _requestSeq = 0;

  @override
  void initState() {
    super.initState();
    // Run after the first frame: _resolveAddress calls setState.
    WidgetsBinding.instance.addPostFrameCallback((_) => _init());
  }

  Future<void> _init() async {
    // Without an explicit start point, center on the last known device position.
    if (widget.initialLat == null || widget.initialLng == null) {
      try {
        final last = await Geolocator.getLastKnownPosition();
        if (last != null && mounted) {
          _lat = last.latitude;
          _lng = last.longitude;
          _mapController.move(LatLng(_lat, _lng), _mapController.camera.zoom);
        }
      } on Exception catch (_) {
        // Keep the default (Quito).
      }
    }
    if (mounted) await _resolveAddress(_lat, _lng);
  }

  @override
  void dispose() {
    _mapController.dispose();
    super.dispose();
  }

  Future<void> _onMapIdle(LatLng center) async {
    final lat = center.latitude;
    final lng = center.longitude;
    if (!mounted || (lat == _lat && lng == _lng && _address != null)) return;
    setState(() {
      _lat = lat;
      _lng = lng;
    });
    await _resolveAddress(lat, lng);
  }

  Future<void> _resolveAddress(double lat, double lng) async {
    final seq = ++_requestSeq;
    setState(() => _resolving = true);

    var address = _coordsLabel(lat, lng);
    try {
      // OpenStreetMap Nominatim (free, no key).
      address = await GeocodingService.instance.reverse(lat, lng) ?? address;
    } on Exception catch (_) {
      // Keep the coordinates label.
    }

    // Ignore stale responses if the user kept moving the map.
    if (!mounted || seq != _requestSeq) return;
    setState(() {
      _address = address;
      _resolving = false;
    });
  }

  String _coordsLabel(double lat, double lng) =>
      'Lat: ${lat.toStringAsFixed(5)}, Lng: ${lng.toStringAsFixed(5)}';

  void _confirm() {
    context.pop(
      DestinationSearchResult(
        lat: _lat,
        lng: _lng,
        address: _address ?? _coordsLabel(_lat, _lng),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: Stack(
        children: [
          MapWidget(
            initialLat: _lat,
            initialLng: _lng,
            initialZoom: 16,
            controller: _mapController,
            showMyLocation: true,
            onCameraIdle: _onMapIdle,
            // Tapping a point moves it under the center pin.
            onTap: (point) =>
                _mapController.move(point, _mapController.camera.zoom),
          ),

          // Fixed center pin (tip of the icon marks the selected point).
          const IgnorePointer(
            child: Center(
              child: Padding(
                padding: EdgeInsets.only(bottom: 40),
                child:
                    Icon(Icons.location_pin, size: 48, color: AppColors.error),
              ),
            ),
          ),

          // Address + confirm
          Positioned(
            left: 16,
            right: 16,
            bottom: 24 + MediaQuery.of(context).padding.bottom,
            child: Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.place_outlined),
                        const SizedBox(width: 8),
                        Expanded(
                          child: _resolving
                              ? const LinearProgressIndicator()
                              : Text(
                                  _address ?? _coordsLabel(_lat, _lng),
                                  style: AppTextStyles.bodyMedium,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    ElevatedButton(
                      onPressed: _resolving ? null : _confirm,
                      child: const Text('Confirmar ubicación'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
