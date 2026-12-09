import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../../../shared/widgets/error_state.dart';
import '../../../../shared/widgets/map_widget.dart';
import '../providers/route_provider.dart';

class RouteDetailPage extends ConsumerWidget {
  const RouteDetailPage({required this.routeId, super.key});

  final String routeId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context)!;
    final routeAsync = ref.watch(routeDetailProvider(routeId));

    return Scaffold(
      appBar: AppBar(title: Text(l10n.routeDetail)),
      body: routeAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, _) => ErrorState(
          message: error.toString(),
          onRetry: () => ref.invalidate(routeDetailProvider(routeId)),
        ),
        data: (route) {
          return Column(
            children: [
              // Map
              SizedBox(
                height: 250,
                child: MapWidget.map(
                  initialLat:
                      route.stops.isNotEmpty ? route.stops.first.lat : -0.1807,
                  initialLng:
                      route.stops.isNotEmpty ? route.stops.first.lng : -78.4678,
                  initialZoom: 13,
                  fitToContent: true,
                  markers: [
                    for (final (i, stop) in route.stops.indexed)
                      MapMarker(
                        lat: stop.lat,
                        lng: stop.lng,
                        label: stop.name,
                        kind: i == 0
                            ? MapMarkerKind.origin
                            : i == route.stops.length - 1
                                ? MapMarkerKind.destination
                                : MapMarkerKind.stop,
                      ),
                  ],
                  polylines: [
                    if (route.stops.length >= 2)
                      MapPolyline.fromLatLngs(
                        route.stops.map((s) => (s.lat, s.lng)),
                      ),
                  ],
                ),
              ),

              // Route info
              Expanded(
                child: ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    Text(route.name, style: AppTextStyles.headlineMedium),
                    const SizedBox(height: 4),
                    if (route.endpointsLabel.isNotEmpty)
                      Text(
                        route.endpointsLabel,
                        style: AppTextStyles.bodyMedium,
                      ),
                    if (route.categoryName.isNotEmpty)
                      Text(
                        route.categoryName,
                        style: AppTextStyles.bodyMedium
                            .copyWith(color: AppColors.grey500),
                      ),
                    if (route.estimatedDurationMinutes != null)
                      Text(
                        'Duración aprox. ${route.estimatedDurationMinutes} min',
                        style: AppTextStyles.bodySmall
                            .copyWith(color: AppColors.grey700),
                      ),
                    if (route.operatingHours != null) ...[
                      const SizedBox(height: 4),
                      Text(
                        route.operatingHours!,
                        style: AppTextStyles.bodySmall
                            .copyWith(color: AppColors.grey700),
                      ),
                    ],
                    const SizedBox(height: 16),
                    Text(
                      route.hasPrice
                          ? '${route.priceLabel} / asiento'
                          : 'Tarifa por confirmar',
                      style: AppTextStyles.titleLarge
                          .copyWith(color: AppColors.primary),
                    ),
                    const SizedBox(height: 24),
                    Text(l10n.stops, style: AppTextStyles.titleLarge),
                    const SizedBox(height: 8),
                    ...route.stops.map((stop) {
                      final isFirst = stop == route.stops.first;
                      final isLast = stop == route.stops.last;
                      return _StopTile(
                        name: stop.name,
                        reference: stop.referencePoint,
                        isFirst: isFirst,
                        isLast: isLast,
                      );
                    }),
                  ],
                ),
              ),

              // Bottom CTA
              SafeArea(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: AppButton(
                    label: l10n.bookSeat,
                    // A booking needs a boarding and an alighting stop.
                    onPressed: route.stops.length < 2
                        ? null
                        : () => context.push(
                              '/booking/step1',
                              extra: {'routeId': route.id},
                            ),
                  ),
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _StopTile extends StatelessWidget {
  const _StopTile({
    required this.name,
    this.reference,
    this.isFirst = false,
    this.isLast = false,
  });

  final String name;
  final String? reference;
  final bool isFirst;
  final bool isLast;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Column(
          children: [
            Icon(
              isFirst
                  ? Icons.trip_origin
                  : isLast
                      ? Icons.location_on
                      : Icons.circle,
              size: isFirst || isLast ? 20 : 12,
              color: isFirst || isLast ? AppColors.primary : AppColors.grey300,
            ),
            if (!isLast)
              Container(
                width: 2,
                height: 32,
                color: AppColors.grey300,
              ),
          ],
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(name, style: AppTextStyles.bodyLarge),
                if (reference != null)
                  Text(
                    reference!,
                    style: AppTextStyles.bodySmall
                        .copyWith(color: AppColors.grey500),
                  ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}
