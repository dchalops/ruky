import 'dart:async';

import 'package:flutter/foundation.dart' show listEquals;
import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import 'package:ruky_app/core/constants/app_constants.dart';
import 'package:url_launcher/url_launcher.dart';

export 'package:flutter_map/flutter_map.dart' show MapController;
export 'package:latlong2/latlong.dart' show LatLng;

/// Raster basemap: standard OpenStreetMap tiles — free and without API key
/// (CARTO basemaps now require a key). Fine for development / low volume
/// under the OSM tile usage policy (identifying user agent, no bulk
/// downloads); production should use a paid provider or its own tile server.
const _tileUrlTemplate = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const _tileSubdomains = <String>[];

/// Identifies the app to the tile servers (required by the OSM usage policy).
const _userAgentPackageName = 'ec.ruky.ruky_app';
const _attributionUrl = 'https://www.openstreetmap.org/copyright';

/// What a [MapMarker] represents; drives its look.
enum MapMarkerKind {
  /// Intermediate route stop.
  stop,

  /// Highlighted stop (e.g. the next one on the trip).
  currentStop,

  /// Trip origin / pickup point.
  origin,

  /// Trip destination / drop-off point.
  destination,

  /// Vehicle or driver position.
  vehicle,
}

class MapMarker {
  const MapMarker({
    required this.lat,
    required this.lng,
    this.kind = MapMarkerKind.stop,
    this.label,
  });

  final double lat;
  final double lng;
  final MapMarkerKind kind;

  /// Optional tooltip text (e.g. stop name).
  final String? label;

  LatLng get point => LatLng(lat, lng);
}

class MapPolyline {
  const MapPolyline({required this.points, this.color, this.width = 4});

  /// Builds a polyline from `(lat, lng)` pairs, e.g. the ordered route stops.
  factory MapPolyline.fromLatLngs(
    Iterable<(double, double)> coords, {
    Color? color,
    double width = 4,
  }) =>
      MapPolyline(
        points: [for (final (lat, lng) in coords) LatLng(lat, lng)],
        color: color,
        width: width,
      );

  final List<LatLng> points;

  /// Defaults to the theme's primary color.
  final Color? color;
  final double width;
}

/// Token-less map (OpenStreetMap tiles via flutter_map).
///
/// * [markers] / [polylines]: overlays.
/// * [fitToContent]: fit the camera to markers + polylines (when there are at
///   least two distinct points) instead of using the initial center/zoom; the
///   camera is re-fitted when the content changes.
/// * [followCenter]: move the camera when [initialLat]/[initialLng] change.
/// * [showMyLocation]: blue dot with the device position (only if location
///   permission was already granted; never prompts).
/// * [onCameraIdle]: called with the map center once the camera stops moving.
class MapWidget extends StatefulWidget {
  const MapWidget({
    super.key,
    this.initialLat = AppConstants.quitoLat,
    this.initialLng = AppConstants.quitoLng,
    this.initialZoom = 13.0,
    this.markers = const [],
    this.polylines = const [],
    this.fitToContent = false,
    this.followCenter = false,
    this.interactive = true,
    this.showMyLocation = false,
    this.centerOnMyLocation = false,
    this.onTap,
    this.onCameraIdle,
    this.controller,
  });

  final double initialLat;
  final double initialLng;
  final double initialZoom;
  final List<MapMarker> markers;
  final List<MapPolyline> polylines;
  final bool fitToContent;
  final bool followCenter;
  final bool interactive;
  final bool showMyLocation;
  final bool centerOnMyLocation;
  final void Function(LatLng point)? onTap;
  final void Function(LatLng center)? onCameraIdle;
  final MapController? controller;

  /// Kept for backwards compatibility with existing call sites.
  static Widget map({
    Key? key,
    double initialLat = AppConstants.quitoLat,
    double initialLng = AppConstants.quitoLng,
    double initialZoom = 13.0,
    List<MapMarker> markers = const [],
    List<MapPolyline> polylines = const [],
    bool fitToContent = false,
    bool followCenter = false,
    bool interactive = true,
    bool showMyLocation = false,
    bool centerOnMyLocation = false,
    void Function(LatLng point)? onTap,
    void Function(LatLng center)? onCameraIdle,
    MapController? controller,
  }) {
    return MapWidget(
      key: key,
      initialLat: initialLat,
      initialLng: initialLng,
      initialZoom: initialZoom,
      markers: markers,
      polylines: polylines,
      fitToContent: fitToContent,
      followCenter: followCenter,
      interactive: interactive,
      showMyLocation: showMyLocation,
      centerOnMyLocation: centerOnMyLocation,
      onTap: onTap,
      onCameraIdle: onCameraIdle,
      controller: controller,
    );
  }

  @override
  State<MapWidget> createState() => _MapWidgetState();
}

class _MapWidgetState extends State<MapWidget> {
  static const _fitPadding = EdgeInsets.all(48);
  static const _fitMaxZoom = 16.0;

  late final MapController _controller = widget.controller ?? MapController();
  bool _ready = false;
  Timer? _idleTimer;
  StreamSubscription<Position>? _positionSub;
  LatLng? _myLocation;
  bool _centeredOnMyLocation = false;

  @override
  void initState() {
    super.initState();
    if (widget.showMyLocation) unawaited(_startLocation());
  }

  @override
  void didUpdateWidget(covariant MapWidget oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_ready) return;

    if (widget.fitToContent) {
      final points = _contentPoints(widget);
      if (!listEquals(points, _contentPoints(oldWidget)) && _fit(points)) {
        return;
      }
    }
    if (widget.followCenter &&
        (widget.initialLat != oldWidget.initialLat ||
            widget.initialLng != oldWidget.initialLng)) {
      _controller.move(
        LatLng(widget.initialLat, widget.initialLng),
        _controller.camera.zoom,
      );
    }
  }

  @override
  void dispose() {
    _idleTimer?.cancel();
    unawaited(_positionSub?.cancel());
    if (widget.controller == null) _controller.dispose();
    super.dispose();
  }

  static List<LatLng> _contentPoints(MapWidget w) => [
        for (final m in w.markers) m.point,
        for (final p in w.polylines) ...p.points,
      ];

  static bool _hasExtent(List<LatLng> points) =>
      points.length >= 2 && points.any((p) => p != points.first);

  /// Fits the camera to [points]; returns false when they have no extent.
  bool _fit(List<LatLng> points) {
    if (!_hasExtent(points)) return false;
    _controller.fitCamera(
      CameraFit.coordinates(
        coordinates: points,
        padding: _fitPadding,
        maxZoom: _fitMaxZoom,
      ),
    );
    return true;
  }

  Future<void> _startLocation() async {
    try {
      final permission = await Geolocator.checkPermission();
      if (permission != LocationPermission.whileInUse &&
          permission != LocationPermission.always) {
        return;
      }
      final last = await Geolocator.getLastKnownPosition();
      if (last != null) _onPosition(last);
      if (!mounted) return;
      _positionSub = Geolocator.getPositionStream(
        locationSettings: const LocationSettings(distanceFilter: 10),
      ).listen(_onPosition, onError: (Object _) {});
    } on Exception catch (_) {
      // Location unavailable: the map still works without the blue dot.
    }
  }

  void _onPosition(Position position) {
    if (!mounted) return;
    setState(() => _myLocation = LatLng(position.latitude, position.longitude));
    _maybeCenterOnMyLocation();
  }

  void _maybeCenterOnMyLocation() {
    final location = _myLocation;
    if (!widget.centerOnMyLocation ||
        _centeredOnMyLocation ||
        !_ready ||
        location == null) {
      return;
    }
    _centeredOnMyLocation = true;
    _controller.move(location, _controller.camera.zoom);
  }

  void _onMapReady() {
    _ready = true;
    _maybeCenterOnMyLocation();
  }

  void _onPositionChanged(MapCamera camera, bool hasGesture) {
    final onIdle = widget.onCameraIdle;
    if (onIdle == null) return;
    _idleTimer?.cancel();
    _idleTimer = Timer(
      const Duration(milliseconds: 400),
      () {
        if (mounted) onIdle(_controller.camera.center);
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final points = _contentPoints(widget);
    final fitInitially = widget.fitToContent && _hasExtent(points);
    final myLocation = _myLocation;

    return FlutterMap(
      mapController: _controller,
      options: MapOptions(
        initialCenter: LatLng(widget.initialLat, widget.initialLng),
        initialZoom: widget.initialZoom,
        initialCameraFit: fitInitially
            ? CameraFit.coordinates(
                coordinates: points,
                padding: _fitPadding,
                maxZoom: _fitMaxZoom,
              )
            : null,
        minZoom: 3,
        maxZoom: 19,
        backgroundColor: const Color(0xFFE8E4DC),
        interactionOptions: InteractionOptions(
          flags: widget.interactive
              ? InteractiveFlag.all & ~InteractiveFlag.rotate
              : InteractiveFlag.none,
        ),
        onTap: widget.onTap == null
            ? null
            : (_, point) => widget.onTap?.call(point),
        onPositionChanged: _onPositionChanged,
        onMapReady: _onMapReady,
      ),
      children: [
        TileLayer(
          urlTemplate: _tileUrlTemplate,
          subdomains: _tileSubdomains,
          userAgentPackageName: _userAgentPackageName,
          // Retina simulation would multiply the tile requests (OSM policy).
          retinaMode: false,
        ),
        if (widget.polylines.isNotEmpty)
          PolylineLayer(
            polylines: [
              for (final p in widget.polylines)
                Polyline(
                  points: p.points,
                  color: p.color ?? colors.primary,
                  strokeWidth: p.width,
                  borderStrokeWidth: 1.5,
                  borderColor: Colors.white,
                ),
            ],
          ),
        MarkerLayer(
          markers: [
            if (myLocation != null)
              Marker(
                point: myLocation,
                width: 22,
                height: 22,
                child: const _MyLocationDot(),
              ),
            for (final m in widget.markers) _buildMarker(m, colors),
          ],
        ),
        SimpleAttributionWidget(
          source: const Text('colaboradores de OpenStreetMap'),
          onTap: () => unawaited(
            launchUrl(
              Uri.parse(_attributionUrl),
              mode: LaunchMode.externalApplication,
            ),
          ),
        ),
      ],
    );
  }

  Marker _buildMarker(MapMarker m, ColorScheme colors) {
    final (double size, Alignment? alignment, Widget child) = switch (m.kind) {
      MapMarkerKind.stop => (
          18,
          null,
          _Dot(fill: Colors.white, border: colors.primary, borderWidth: 4),
        ),
      MapMarkerKind.currentStop => (
          26,
          null,
          _Dot(fill: colors.primary, border: Colors.white, borderWidth: 4),
        ),
      MapMarkerKind.origin => (
          24,
          null,
          const _Dot(
            fill: Color(0xFF2E7D32),
            border: Colors.white,
            borderWidth: 4,
          ),
        ),
      MapMarkerKind.destination => (
          44,
          Alignment.topCenter,
          Icon(Icons.location_pin, size: 44, color: colors.error),
        ),
      MapMarkerKind.vehicle => (
          38,
          null,
          _Dot(
            fill: colors.primary,
            border: Colors.white,
            borderWidth: 3,
            child: const Icon(
              Icons.directions_car,
              size: 20,
              color: Colors.white,
            ),
          ),
        ),
    };

    final label = m.label;
    return Marker(
      point: m.point,
      width: size,
      height: size,
      alignment: alignment,
      child: label == null ? child : Tooltip(message: label, child: child),
    );
  }
}

class _Dot extends StatelessWidget {
  const _Dot({
    required this.fill,
    required this.border,
    required this.borderWidth,
    this.child,
  });

  final Color fill;
  final Color border;
  final double borderWidth;
  final Widget? child;

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: BoxDecoration(
        color: fill,
        shape: BoxShape.circle,
        border: Border.all(color: border, width: borderWidth),
        boxShadow: const [
          BoxShadow(color: Color(0x40000000), blurRadius: 4, offset: Offset(0, 1)),
        ],
      ),
      child: Center(child: child),
    );
  }
}

class _MyLocationDot extends StatelessWidget {
  const _MyLocationDot();

  @override
  Widget build(BuildContext context) {
    return const _Dot(
      fill: Color(0xFF1E88E5),
      border: Colors.white,
      borderWidth: 3,
    );
  }
}
