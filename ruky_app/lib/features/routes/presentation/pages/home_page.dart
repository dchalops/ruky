import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../core/config/env.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/widgets/empty_state.dart';
import '../../../../shared/widgets/error_state.dart';
import '../../../../shared/widgets/gradient_header.dart';
import '../../../private_ride/presentation/providers/dispatch_provider.dart';
import '../../../private_ride/presentation/widgets/active_ride_card.dart';
import '../../domain/entities/route.dart';
import '../providers/route_provider.dart';
import '../../../../shared/widgets/ad_banner.dart';
import '../../../referrals/referrals.dart';

class HomePage extends ConsumerWidget {
  const HomePage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context)!;
    final routesAsync = ref.watch(nearbyRoutesProvider);

    return Scaffold(
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _HomeHeader(
            title: l10n.homeTitle,
            searchHint: l10n.searchRoutes,
            onSearch: () => context.push('/search'),
            onRefer: () => context.push('/referrals'),
          ),
          // On-demand private ride (Uber-like): request now or schedule it.
          if (Env.privateRideEnabled) const _MyRidesBanner(),
          if (Env.privateRideEnabled) const _PrivateRideCta(),
          Expanded(
            child: routesAsync.when(
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (error, _) => ErrorState(
                message: error.toString(),
                onRetry: () => ref.invalidate(nearbyRoutesProvider),
              ),
              data: (routes) {
                if (routes.isEmpty) {
                  return EmptyState(
                    message: l10n.noRoutesFound,
                    icon: Icons.route,
                  );
                }

                return RefreshIndicator(
                  onRefresh: () async => ref.invalidate(nearbyRoutesProvider),
                  child: ListView.builder(
                    padding: const EdgeInsets.fromLTRB(16, 20, 16, 16),
                    itemCount: routes.length + 1,
                    itemBuilder: (context, index) {
                      if (index == 0) {
                        // Ad space (panel → Publicidad) scrolls with the
                        // list, so it never hides the routes.
                        return Padding(
                          padding: const EdgeInsets.only(bottom: 14),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              const AdBanner(
                                placement: 'HOME_BANNER',
                                padding: EdgeInsets.only(bottom: 16),
                              ),
                              Row(
                                children: [
                                  Container(
                                    width: 6,
                                    height: 22,
                                    decoration: BoxDecoration(
                                      gradient: AppColors.warmGradient,
                                      borderRadius: BorderRadius.circular(3),
                                    ),
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Text(
                                      l10n.nearbyRoutes,
                                      style: AppTextStyles.headlineMedium,
                                    ),
                                  ),
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 10,
                                      vertical: 4,
                                    ),
                                    decoration: BoxDecoration(
                                      color: AppColors.primaryContainer,
                                      borderRadius: BorderRadius.circular(12),
                                    ),
                                    child: Text(
                                      '${routes.length}',
                                      style: AppTextStyles.labelLarge.copyWith(
                                          color: AppColors.primaryDark),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        );
                      }

                      return _RouteCard(
                        route: routes[index - 1],
                        color: AppColors.routeColor(index - 1),
                      );
                    },
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class _HomeHeader extends StatelessWidget {
  const _HomeHeader({
    required this.title,
    required this.searchHint,
    required this.onSearch,
    required this.onRefer,
  });

  final String title;
  final String searchHint;
  final VoidCallback onSearch;
  final VoidCallback onRefer;

  @override
  Widget build(BuildContext context) {
    // Compact (≈ 120 px): leaves room for the routes below.
    return GradientHeader(
      padding: const EdgeInsets.fromLTRB(16, 6, 16, 14),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 30,
                height: 30,
                decoration: BoxDecoration(
                  color: AppColors.white.withValues(alpha: 0.2),
                  borderRadius: BorderRadius.circular(9),
                ),
                child: const Icon(
                  Icons.directions_bus_rounded,
                  color: AppColors.white,
                  size: 18,
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  '$title · ¿A dónde vamos hoy?',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: AppTextStyles.titleMedium.copyWith(
                    color: AppColors.white,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              ReferFriendButton(onTap: onRefer),
            ],
          ),
          const SizedBox(height: 10),
          Material(
            color: AppColors.white,
            borderRadius: BorderRadius.circular(14),
            elevation: 3,
            shadowColor: AppColors.primaryDark.withValues(alpha: 0.4),
            child: InkWell(
              borderRadius: BorderRadius.circular(14),
              onTap: onSearch,
              child: Padding(
                padding:
                    const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
                child: Row(
                  children: [
                    const Icon(Icons.search_rounded,
                        color: AppColors.primary, size: 20),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        searchHint,
                        style: AppTextStyles.bodyMedium
                            .copyWith(color: AppColors.grey500),
                      ),
                    ),
                    const Icon(Icons.tune_rounded,
                        size: 18, color: AppColors.coral),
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

class _RouteCard extends StatelessWidget {
  const _RouteCard({required this.route, required this.color});

  final AppRoute route;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final darker = Color.lerp(color, AppColors.black, 0.2)!;

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      shadowColor: color.withValues(alpha: 0.22),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () => context.push('/routes/${route.id}'),
        child: IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(width: 5, color: color),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Row(
                    children: [
                      Container(
                        width: 52,
                        height: 52,
                        decoration: BoxDecoration(
                          gradient: LinearGradient(
                            begin: Alignment.topLeft,
                            end: Alignment.bottomRight,
                            colors: [color, darker],
                          ),
                          borderRadius: BorderRadius.circular(16),
                          boxShadow: [
                            BoxShadow(
                              color: color.withValues(alpha: 0.35),
                              blurRadius: 10,
                              offset: const Offset(0, 4),
                            ),
                          ],
                        ),
                        child: Center(
                          child: Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 4),
                            child: FittedBox(
                              child: Text(
                                route.badge,
                                style: AppTextStyles.titleMedium.copyWith(
                                  color: AppColors.white,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Text(
                              route.name,
                              style: AppTextStyles.titleMedium,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                            ),
                            const SizedBox(height: 4),
                            if (route.endpointsLabel.isNotEmpty)
                              Text(
                                route.endpointsLabel,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: AppTextStyles.bodySmall
                                    .copyWith(color: AppColors.grey700),
                              ),
                            const SizedBox(height: 4),
                            Row(
                              children: [
                                Icon(
                                  Icons.place_rounded,
                                  size: 14,
                                  color: color,
                                ),
                                const SizedBox(width: 3),
                                Text(
                                  '${route.stopsCount} paradas',
                                  style: AppTextStyles.labelSmall.copyWith(
                                    color: AppColors.grey700,
                                    letterSpacing: 0,
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 6,
                        ),
                        decoration: BoxDecoration(
                          color: AppColors.accentContainer,
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Text(
                          route.priceLabel,
                          style: AppTextStyles.titleMedium.copyWith(
                            color: AppColors.price,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Entry point to the private ride ("carrera"): a car only for you, now or
/// scheduled for later. Shared routes stay listed below.
class _PrivateRideCta extends StatelessWidget {
  const _PrivateRideCta();

  @override
  Widget build(BuildContext context) {
    // One slim row (≈ 60 px): icon + label + "Ahora" / "Programar".
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 10, 16, 0),
      child: Container(
        padding: const EdgeInsets.fromLTRB(12, 8, 8, 8),
        decoration: BoxDecoration(
          gradient: AppColors.warmGradient,
          borderRadius: BorderRadius.circular(16),
          boxShadow: AppColors.softShadow(AppColors.coral),
        ),
        child: Row(
          children: [
            const Icon(Icons.local_taxi, color: Colors.white, size: 24),
            const SizedBox(width: 8),
            const Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    'Carrera privada',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                        color: Colors.white,
                        fontSize: 14,
                        fontWeight: FontWeight.w800),
                  ),
                  Text(
                    'De puerta a puerta',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: Colors.white, fontSize: 11.5),
                  ),
                ],
              ),
            ),
            FilledButton.icon(
              onPressed: () => context.push('/private-ride'),
              icon: const Icon(Icons.flash_on, size: 18),
              label: const Text('Ahora'),
              style: FilledButton.styleFrom(
                visualDensity: VisualDensity.compact,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                minimumSize: const Size(0, 38),
                backgroundColor: Colors.white,
                foregroundColor: AppColors.coral,
              ),
            ),
            const SizedBox(width: 6),
            OutlinedButton.icon(
              onPressed: () =>
                  context.push('/private-ride', extra: {'schedule': true}),
              icon: const Icon(Icons.event, size: 18),
              label: const Text('Programar', maxLines: 1),
              style: OutlinedButton.styleFrom(
                visualDensity: VisualDensity.compact,
                padding: const EdgeInsets.symmetric(horizontal: 10),
                minimumSize: const Size(0, 38),
                foregroundColor: Colors.white,
                side: const BorderSide(color: Colors.white, width: 1.4),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// The passenger's private rides under way or scheduled (tap → tracking).
class _MyRidesBanner extends ConsumerWidget {
  const _MyRidesBanner();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final rides = ref.watch(myActiveRidesProvider).valueOrNull ?? const [];
    if (rides.isEmpty) return const SizedBox.shrink();
    // Compact horizontal row (~90 px): the routes below stay visible.
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 10, 0, 0),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  rides.length == 1
                      ? 'Tu carrera privada'
                      : 'Tus carreras privadas (${rides.length})',
                  style: const TextStyle(
                      fontSize: 14, fontWeight: FontWeight.w800),
                ),
              ),
              TextButton(
                onPressed: () => context.go('/trips?tab=taxi'),
                style: TextButton.styleFrom(
                  visualDensity: VisualDensity.compact,
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                ),
                child: const Text('Ver todas'),
              ),
            ],
          ),
          SizedBox(
            height: 64,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.only(right: 6),
              children: [for (final r in rides) ActiveRideChip(ride: r)],
            ),
          ),
        ],
      ),
    );
  }
}
