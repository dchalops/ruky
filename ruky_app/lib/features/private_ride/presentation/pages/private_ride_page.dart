import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../core/constants/app_constants.dart';
import '../../../../shared/widgets/map_widget.dart';
import '../providers/dispatch_provider.dart';
import '../widgets/quote_card.dart';
import 'destination_search_page.dart';
import '../../../../shared/services/geocoding_service.dart';
import '../../../wallet/promotions.dart';

class PrivateRidePage extends ConsumerStatefulWidget {
  const PrivateRidePage({this.startScheduled = false, super.key});

  /// Opened from "Programar": start with a pickup time one hour ahead.
  final bool startScheduled;

  @override
  ConsumerState<PrivateRidePage> createState() => _PrivateRidePageState();
}

class _PrivateRidePageState extends ConsumerState<PrivateRidePage> {
  /// Pickup time for a scheduled ride ("Programar"); null = now.
  DateTime? _scheduledAt;

  // Origin
  double? _originLat;
  double? _originLng;
  String? _originAddress;
  bool _originLoading = true;

  // Destination
  double? _destLat;
  double? _destLng;
  String? _destAddress;

  @override
  void initState() {
    super.initState();
    if (widget.startScheduled) {
      final t = DateTime.now().add(const Duration(hours: 1));
      _scheduledAt =
          DateTime(t.year, t.month, t.day, t.hour, (t.minute ~/ 15) * 15);
    }
    _loadCurrentLocation();
  }

  @override
  void dispose() {
    super.dispose();
  }

  // ── Load current GPS location as origin ──

  Future<void> _loadCurrentLocation() async {
    try {
      final permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever) {
        final requested = await Geolocator.requestPermission();
        if (requested == LocationPermission.denied ||
            requested == LocationPermission.deniedForever) {
          if (!mounted) return;
          setState(() {
            _originLat = AppConstants.quitoLat;
            _originLng = AppConstants.quitoLng;
            _originAddress = 'Ubicación actual no disponible';
            _originLoading = false;
          });
          return;
        }
      }

      final position = await Geolocator.getCurrentPosition(
        desiredAccuracy: LocationAccuracy.high,
        timeLimit: const Duration(seconds: 10),
      );

      if (!mounted) return;
      setState(() {
        _originLat = position.latitude;
        _originLng = position.longitude;
        _originLoading = false;
      });

      // Reverse geocode
      await _reverseGeocode(position.latitude, position.longitude);
    } on Exception catch (_) {
      if (!mounted) return;
      setState(() {
        _originLat = AppConstants.quitoLat;
        _originLng = AppConstants.quitoLng;
        _originAddress = 'No se pudo obtener tu ubicación';
        _originLoading = false;
      });
    }
  }

  Future<void> _reverseGeocode(double lat, double lng) async {
    try {
      // OpenStreetMap Nominatim (free, no key).
      final address = await GeocodingService.instance.reverse(lat, lng);
      if (address != null && mounted) {
        setState(() => _originAddress = address);
      }
    } on Exception catch (_) {
      if (mounted) {
        setState(() {
          _originAddress = 'Lat: ${lat.toStringAsFixed(4)}, '
              'Lng: ${lng.toStringAsFixed(4)}';
        });
      }
    }
  }

  // ── Destination selection ──

  Future<void> _selectDestination() async {
    final result = await context.push<DestinationSearchResult>(
      '/private-ride/search-destination',
      extra: PlaceSearchArgs(
        forPickup: false,
        nearLat: _destLat ?? _originLat,
        nearLng: _destLng ?? _originLng,
      ),
    );

    if (result == null || !mounted) return;

    setState(() {
      _destLat = result.lat;
      _destLng = result.lng;
      _destAddress = result.address;
    });

    // Auto-fetch quote when both origin and destination are set
    _fetchQuote();
  }

  // ── Change origin ──

  Future<void> _changeOrigin() async {
    final result = await context.push<DestinationSearchResult>(
      '/private-ride/search-destination',
      extra: PlaceSearchArgs(
        forPickup: true,
        nearLat: _originLat,
        nearLng: _originLng,
      ),
    );

    if (result == null || !mounted) return;

    setState(() {
      _originLat = result.lat;
      _originLng = result.lng;
      _originAddress = result.address;
    });

    // Re-fetch quote if destination is set
    if (_destLat != null && _destLng != null) {
      _fetchQuote();
    }
  }

  // ── Swap pickup and destination ──

  void _swap() {
    if (_destLat == null || _originLat == null) return;
    setState(() {
      final lat = _originLat, lng = _originLng, address = _originAddress;
      _originLat = _destLat;
      _originLng = _destLng;
      _originAddress = _destAddress;
      _destLat = lat;
      _destLng = lng;
      _destAddress = address;
    });
    _fetchQuote();
  }

  /// GPS unavailable: the pickup is only a placeholder (center of Quito).
  bool get _originUnknown =>
      !_originLoading &&
      (_originAddress == 'Ubicación actual no disponible' ||
          _originAddress == 'No se pudo obtener tu ubicación');

  // ── Fetch quote ──

  void _fetchQuote() {
    if (_originLat == null ||
        _originLng == null ||
        _destLat == null ||
        _destLng == null ||
        _originUnknown) {
      return;
    }

    ref.read(dispatchStateProvider.notifier).getQuote(
          originLat: _originLat!,
          originLng: _originLng!,
          destLat: _destLat!,
          destLng: _destLng!,
          // Must match the request's scheduled_at (dispatch validates it).
          scheduledAt: _scheduledAt,
        );
  }

  // ── Confirm ride ──

  Future<void> _confirmRide(RidePayment payment) async {
    final dispatchState = ref.read(dispatchStateProvider);
    if (dispatchState is! DispatchQuoted) return;

    await ref.read(dispatchStateProvider.notifier).confirmRequest(
          quoteId: dispatchState.quote.quoteId,
          originAddress: _originAddress ?? 'Origen',
          destAddress: _destAddress ?? 'Destino',
          scheduledAt: _scheduledAt,
          paymentMethodId: payment.methodId,
        );
  }

  @override
  Widget build(BuildContext context) {
    final dispatchState = ref.watch(dispatchStateProvider);

    // Navigate to tracking when searching/assigned
    ref.listen<DispatchState>(dispatchStateProvider, (prev, next) {
      // Only on the initial confirm; a reassignment (driver backed out)
      // also emits DispatchSearching while tracking is already open.
      if (next is DispatchSearching && prev is DispatchQuoted) {
        ref.invalidate(myActiveRidesProvider);
        context.push('/private-ride/tracking/${next.requestId}');
      }
      if (next is DispatchScheduled && prev is DispatchQuoted) {
        ref.invalidate(myActiveRidesProvider);
        context.push('/private-ride/tracking/${next.request.requestId}');
      }
    });

    return Scaffold(
      body: Stack(
        children: [
          // Map
          MapWidget.map(
            initialLat: _originLat ?? AppConstants.quitoLat,
            initialLng: _originLng ?? AppConstants.quitoLng,
            initialZoom: 15,
            followCenter: true,
            fitToContent: true,
            markers: [
              if (_originLat != null && _originLng != null)
                MapMarker(
                  lat: _originLat!,
                  lng: _originLng!,
                  kind: MapMarkerKind.origin,
                ),
              if (_destLat != null && _destLng != null)
                MapMarker(
                  lat: _destLat!,
                  lng: _destLng!,
                  kind: MapMarkerKind.destination,
                ),
            ],
          ),

          // Back button
          Positioned(
            top: MediaQuery.of(context).padding.top + 8,
            left: 8,
            child: CircleAvatar(
              backgroundColor: AppColors.white,
              child: IconButton(
                icon: const Icon(Icons.arrow_back),
                onPressed: () => context.pop(),
              ),
            ),
          ),

          // Bottom sheet
          Positioned(
            bottom: 0,
            left: 0,
            right: 0,
            child: _buildBottomSheet(dispatchState),
          ),
        ],
      ),
    );
  }

  Widget _buildBottomSheet(DispatchState dispatchState) {
    return SafeArea(
      child: Container(
        decoration: const BoxDecoration(
          color: AppColors.white,
          borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
          boxShadow: [
            BoxShadow(
              color: Color(0x1A000000),
              blurRadius: 16,
              offset: Offset(0, -4),
            ),
          ],
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            // Drag handle
            Center(
              child: Container(
                margin: const EdgeInsets.only(top: 8),
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: AppColors.grey300,
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
            ),

            const SizedBox(height: 12),

            // Title
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text('¿A dónde vamos?', style: AppTextStyles.titleLarge),
                  const SizedBox(height: 2),
                  Text(
                    _destAddress == null
                        ? 'Confirma dónde te recogemos y elige tu destino.'
                        : 'Toca un punto para cambiarlo.',
                    style: AppTextStyles.bodySmall.copyWith(
                      color: AppColors.grey500,
                    ),
                  ),
                ],
              ),
            ),

            const SizedBox(height: 12),

            _RouteCard(
              pickupLabel: _originLoading
                  ? 'Buscando tu ubicación…'
                  : _originUnknown
                      ? 'Toca para elegir dónde te recogemos'
                      : _originAddress ?? 'Tu ubicación',
              pickupLoading: _originLoading,
              pickupMissing: _originUnknown,
              destinationLabel: _destAddress,
              onPickupTap: _changeOrigin,
              onDestinationTap: _selectDestination,
              onSwap: _destAddress != null && !_originUnknown ? _swap : null,
            ),

            // Promotion voucher: free ride up to $X, applied on completion.
            Consumer(
              builder: (context, ref, _) {
                final vouchers =
                    ref.watch(myPromotionsProvider).valueOrNull?.vouchers ??
                        const [];
                if (vouchers.isEmpty) return const SizedBox.shrink();
                return Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                  child: VoucherCard(voucher: vouchers.first),
                );
              },
            ),

            if (_destAddress == null)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 10, 16, 4),
                child: Row(
                  children: [
                    const Icon(
                      Icons.payments_outlined,
                      size: 18,
                      color: AppColors.grey500,
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Verás el precio antes de confirmar. '
                        'Servicio en Quito y los valles.',
                        style: AppTextStyles.bodySmall.copyWith(
                          color: AppColors.grey500,
                        ),
                      ),
                    ),
                  ],
                ),
              ),

            const SizedBox(height: 8),

            // Quote / Error / Loading states
            _buildStateContent(dispatchState),
          ],
        ),
      ),
    );
  }

  Widget _buildStateContent(DispatchState dispatchState) {
    return switch (dispatchState) {
      DispatchIdle() => const SizedBox.shrink(),
      DispatchQuoting() => const Padding(
          padding: EdgeInsets.all(24),
          child: Center(child: CircularProgressIndicator()),
        ),
      DispatchQuoted(quote: final quote) => Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            _WhenSelector(
              scheduledAt: _scheduledAt,
              onChanged: (v) {
                setState(() => _scheduledAt = v);
                _fetchQuote(); // re-price for the new pickup time
              },
            ),
            if (_scheduledAt == null && quote.driversNearby == 0)
              Container(
                margin: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppColors.warning.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Icon(Icons.info_outline, color: AppColors.warning),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        'Ahora no hay conductores en línea cerca de tu punto de recogida. '
                        'Si confirmas, seguiremos buscando hasta ${quote.searchWindowMinutes} minutos '
                        'ampliando la zona; si nadie acepta, se cancela sola sin costo.',
                        style: AppTextStyles.bodySmall,
                      ),
                    ),
                  ],
                ),
              ),
            QuoteCard(
              quote: quote,
              onConfirm: _confirmRide,
            ),
          ],
        ),
      DispatchError(message: final message) => Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            children: [
              // E.g. no drivers online right now: offer to schedule instead.
              _WhenSelector(
                scheduledAt: _scheduledAt,
                onChanged: (v) {
                  setState(() => _scheduledAt = v);
                  _fetchQuote();
                },
              ),
              const SizedBox(height: 8),
              Text(
                message,
                style: AppTextStyles.bodyMedium.copyWith(
                  color: AppColors.error,
                ),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 12),
              TextButton(
                onPressed: _fetchQuote,
                child: const Text('Reintentar'),
              ),
            ],
          ),
        ),
      _ => const SizedBox.shrink(),
    };
  }
}

/// Pickup → destination as one card: a timeline on the left, a labelled row
/// for each point and a swap button.
class _RouteCard extends StatelessWidget {
  const _RouteCard({
    required this.pickupLabel,
    required this.pickupLoading,
    required this.pickupMissing,
    required this.destinationLabel,
    required this.onPickupTap,
    required this.onDestinationTap,
    required this.onSwap,
  });

  final String pickupLabel;
  final bool pickupLoading;
  final bool pickupMissing;
  final String? destinationLabel;
  final VoidCallback onPickupTap;
  final VoidCallback onDestinationTap;
  final VoidCallback? onSwap;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.symmetric(horizontal: 16),
      decoration: BoxDecoration(
        color: AppColors.grey50,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppColors.grey200),
      ),
      child: Row(
        children: [
          Expanded(
            child: Column(
              children: [
                _PointRow(
                  marker: const _Dot(color: AppColors.success),
                  caption: 'RECOGIDA',
                  captionColor: AppColors.success,
                  value: pickupLabel,
                  loading: pickupLoading,
                  emphasize: pickupMissing,
                  showLineBelow: true,
                  onTap: onPickupTap,
                ),
                const Padding(
                  padding: EdgeInsets.only(left: 44),
                  child: Divider(height: 1),
                ),
                _PointRow(
                  marker: const _Dot(color: AppColors.error, square: true),
                  caption: 'DESTINO',
                  captionColor: AppColors.error,
                  value: destinationLabel ?? '¿A dónde vas?',
                  placeholder: destinationLabel == null,
                  showLineAbove: true,
                  onTap: onDestinationTap,
                ),
              ],
            ),
          ),
          if (onSwap != null)
            Padding(
              padding: const EdgeInsets.only(right: 4),
              child: IconButton(
                onPressed: onSwap,
                tooltip: 'Intercambiar recogida y destino',
                icon: const Icon(Icons.swap_vert, color: AppColors.grey700),
              ),
            ),
        ],
      ),
    );
  }
}

class _PointRow extends StatelessWidget {
  const _PointRow({
    required this.marker,
    required this.caption,
    required this.captionColor,
    required this.value,
    required this.onTap,
    this.loading = false,
    this.placeholder = false,
    this.emphasize = false,
    this.showLineAbove = false,
    this.showLineBelow = false,
  });

  final Widget marker;
  final String caption;
  final Color captionColor;
  final String value;
  final VoidCallback onTap;
  final bool loading;
  final bool placeholder;
  final bool emphasize;
  final bool showLineAbove;
  final bool showLineBelow;

  @override
  Widget build(BuildContext context) {
    final line = Container(width: 2, color: AppColors.grey300);
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            SizedBox(
              width: 44,
              child: Column(
                children: [
                  Expanded(child: showLineAbove ? line : const SizedBox()),
                  marker,
                  Expanded(child: showLineBelow ? line : const SizedBox()),
                ],
              ),
            ),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(0, 10, 8, 10),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      caption,
                      style: AppTextStyles.bodySmall.copyWith(
                        color: captionColor,
                        fontWeight: FontWeight.w800,
                        letterSpacing: 0.6,
                        fontSize: 11,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Row(
                      children: [
                        if (loading) ...[
                          const SizedBox(
                            width: 14,
                            height: 14,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          ),
                          const SizedBox(width: 8),
                        ],
                        Expanded(
                          child: Text(
                            value,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: placeholder
                                ? AppTextStyles.titleMedium.copyWith(
                                    color: AppColors.primary,
                                    fontWeight: FontWeight.w800,
                                  )
                                : AppTextStyles.bodyMedium.copyWith(
                                    color: emphasize
                                        ? AppColors.warning
                                        : AppColors.black,
                                    fontWeight: emphasize
                                        ? FontWeight.w700
                                        : FontWeight.w500,
                                  ),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
            Icon(
              placeholder ? Icons.search : Icons.edit_outlined,
              size: 18,
              color: placeholder ? AppColors.primary : AppColors.grey500,
            ),
            const SizedBox(width: 8),
          ],
        ),
      ),
    );
  }
}

class _Dot extends StatelessWidget {
  const _Dot({required this.color, this.square = false});

  final Color color;
  final bool square;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 14,
      height: 14,
      decoration: BoxDecoration(
        color: AppColors.white,
        shape: square ? BoxShape.rectangle : BoxShape.circle,
        borderRadius: square ? BorderRadius.circular(3) : null,
        border: Border.all(color: color, width: 4),
      ),
    );
  }
}

/// "¿Cuándo?": now (default) or a scheduled pickup 30 min – 7 days ahead.
class _WhenSelector extends StatelessWidget {
  const _WhenSelector({required this.scheduledAt, required this.onChanged});

  final DateTime? scheduledAt;
  final ValueChanged<DateTime?> onChanged;

  static String _label(DateTime local) {
    const days = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
    const months = [
      'ene',
      'feb',
      'mar',
      'abr',
      'may',
      'jun',
      'jul',
      'ago',
      'sep',
      'oct',
      'nov',
      'dic'
    ];
    final hh = local.hour.toString().padLeft(2, '0');
    final mm = local.minute.toString().padLeft(2, '0');
    return '${days[local.weekday - 1]} ${local.day} ${months[local.month - 1]}, $hh:$mm';
  }

  Future<void> _pick(BuildContext context) async {
    final now = DateTime.now();
    final first = now.add(const Duration(minutes: 35));
    final date = await showDatePicker(
      context: context,
      initialDate: scheduledAt ?? first,
      firstDate: DateTime(first.year, first.month, first.day),
      lastDate: now.add(const Duration(days: 7)),
      helpText: 'Fecha de la carrera',
    );
    if (date == null || !context.mounted) return;
    final time = await showTimePicker(
      context: context,
      initialTime: TimeOfDay.fromDateTime(scheduledAt ?? first),
      helpText: 'Hora de recogida',
    );
    if (time == null || !context.mounted) return;
    final picked =
        DateTime(date.year, date.month, date.day, time.hour, time.minute);
    if (picked.isBefore(now.add(const Duration(minutes: 30)))) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
            content: Text(
                'Programa la carrera con al menos 30 minutos de anticipación.')),
      );
      return;
    }
    onChanged(picked);
  }

  @override
  Widget build(BuildContext context) {
    final scheduled = scheduledAt != null;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
      child: Row(
        children: [
          Expanded(
            child: ChoiceChip(
              avatar: const Icon(Icons.flash_on, size: 18),
              label: const Text('Ahora'),
              selected: !scheduled,
              onSelected: (_) => onChanged(null),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            flex: 2,
            child: ChoiceChip(
              avatar: const Icon(Icons.event, size: 18),
              label: Text(
                scheduled ? _label(scheduledAt!) : 'Programar',
                overflow: TextOverflow.ellipsis,
              ),
              selected: scheduled,
              onSelected: (_) => _pick(context),
            ),
          ),
        ],
      ),
    );
  }
}
