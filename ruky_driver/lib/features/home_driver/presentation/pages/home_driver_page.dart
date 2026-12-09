import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../shared/services/background_gps_service.dart';
import '../../../../shared/services/location_service.dart';
import '../../../../shared/widgets/access_blocked_card.dart';
import '../../../../shared/widgets/ad_banner.dart';
import '../../../../shared/widgets/gradient_header.dart';
import '../../../../shared/widgets/map_widget.dart';
import '../../../../shared/widgets/pico_placa_banner.dart';
import '../../../auth_driver/presentation/providers/auth_driver_provider.dart';
import '../../../private_ride_driver/presentation/providers/driver_board_providers.dart';
import '../../../promotions_driver/driver_promotions.dart';
import '../providers/home_driver_provider.dart';

class HomeDriverPage extends ConsumerStatefulWidget {
  const HomeDriverPage({super.key});

  @override
  ConsumerState<HomeDriverPage> createState() => _HomeDriverPageState();
}

class _HomeDriverPageState extends ConsumerState<HomeDriverPage> {
  Timer? _statusRefresh;
  StreamSubscription<Map<String, dynamic>?>? _forcedOffline;

  @override
  void initState() {
    super.initState();
    _initGps();
    // The server may take the driver offline (GPS gap, block, pico y placa):
    // refresh the state so "En línea" is never stale.
    _statusRefresh = Timer.periodic(
      const Duration(seconds: 30),
      (_) => ref.invalidate(driverStatusProvider),
    );
    _forcedOffline = BackgroundGpsService.forcedOffline.listen((event) {
      if (!mounted) return;
      ref.invalidate(driverStatusProvider);
      final message = event?['message'] as String?;
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(
        content: Text(message ?? 'Quedaste desconectado.'),
        duration: const Duration(seconds: 6),
      ));
    });
  }

  @override
  void dispose() {
    _statusRefresh?.cancel();
    _forcedOffline?.cancel();
    super.dispose();
  }

  Future<void> _initGps() async {
    await BackgroundGpsService.initialize();
    await BackgroundGpsService.stopIfNotAllowed();
  }

  /// Going online needs the location permission (GPS pings + Android 14
  /// foreground service). Returns false and explains why when it is missing.
  Future<bool> _ensureLocationPermission() async {
    if (await LocationService().requestPermission()) return true;
    if (!mounted) return false;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text(
          'Activa la ubicación y permite el acceso para conectarte: '
          'los pasajeros y la central necesitan ver tu posición.',
        ),
      ),
    );
    return false;
  }

  @override
  Widget build(BuildContext context) {
    final statusAsync = ref.watch(driverStatusProvider);
    final toggleState = ref.watch(toggleOnlineProvider);
    final nextTripAsync = ref.watch(nextTripProvider);
    final driverAsync = ref.watch(currentDriverProvider);

    final isOnline = toggleState.valueOrNull ?? false;

    // Sync initial state
    ref.listen(driverStatusProvider, (_, next) {
      next.whenData((status) {
        ref
            .read(toggleOnlineProvider.notifier)
            .setInitialState(status.isOnline);
        if (status.isOnline) {
          final driver = ref.read(currentDriverProvider).valueOrNull;
          if (driver != null && driver.accessEnabled) {
            BackgroundGpsService.ensureRunning(
              driverId: driver.id,
              categoryId: driver.categoryId,
              vehiclePlate: driver.vehiclePlate,
            );
          }
        }
      });
    });

    return Scaffold(
      body: Stack(
        children: [
          // Full-screen map
          const MapWidget2(key: ValueKey('home_map')),

          // Top bar
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: SafeArea(
              child: Padding(
                padding:
                    const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                child: Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: AppColors.white,
                    borderRadius: BorderRadius.circular(32),
                    boxShadow: AppColors.softShadow(
                      isOnline ? AppColors.online : AppColors.offline,
                    ),
                  ),
                  child: Row(
                    children: [
                      _DriverAvatar(
                        isOnline: isOnline,
                        child: driverAsync.when(
                          data: (driver) => Text(
                            driver.firstName.isNotEmpty
                                ? driver.firstName[0].toUpperCase()
                                : '?',
                            style: const TextStyle(
                              color: AppColors.white,
                              fontWeight: FontWeight.w800,
                              fontSize: 18,
                            ),
                          ),
                          loading: () => const Icon(
                            Icons.person,
                            color: AppColors.white,
                          ),
                          error: (_, __) => const Icon(
                            Icons.person,
                            color: AppColors.white,
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Row(
                              children: [
                                AnimatedContainer(
                                  duration: const Duration(milliseconds: 300),
                                  width: 8,
                                  height: 8,
                                  decoration: BoxDecoration(
                                    shape: BoxShape.circle,
                                    color: isOnline
                                        ? AppColors.primaryBright
                                        : AppColors.offline,
                                  ),
                                ),
                                const SizedBox(width: 6),
                                Flexible(
                                  child: Text(
                                    isOnline ? 'En línea' : 'Desconectado',
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: Theme.of(context)
                                        .textTheme
                                        .titleMedium
                                        ?.copyWith(
                                          fontWeight: FontWeight.w800,
                                          color: isOnline
                                              ? AppColors.online
                                              : AppColors.offline,
                                        ),
                                  ),
                                ),
                              ],
                            ),
                            Text(
                              isOnline
                                  ? 'Recibiendo solicitudes'
                                  : 'Conéctate para recibir viajes',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(
                                fontSize: 12,
                                color: AppColors.textMuted,
                              ),
                            ),
                          ],
                        ),
                      ),
                      // Online/Offline toggle
                      _OnlineToggle(
                        isOnline: isOnline,
                        isLoading: toggleState is AsyncLoading,
                        onToggle: () async {
                          final me =
                              ref.read(currentDriverProvider).valueOrNull;
                          if (!isOnline && me != null && !me.accessEnabled) {
                            await AccessBlockedCard.showDialogFor(context, me);
                            return;
                          }
                          if (!isOnline && !await _ensureLocationPermission()) {
                            return;
                          }
                          final error = await ref
                              .read(toggleOnlineProvider.notifier)
                              .toggle();
                          if (error != null) {
                            if (context.mounted) {
                              ScaffoldMessenger.of(context).showSnackBar(
                                SnackBar(content: Text(error)),
                              );
                            }
                            return;
                          }

                          final nowOnline =
                              ref.read(toggleOnlineProvider).valueOrNull ??
                                  false;
                          final driver = ref.read(currentDriverProvider).value;

                          if (nowOnline && driver != null) {
                            final started = await BackgroundGpsService.start(
                              driverId: driver.id,
                              categoryId: driver.categoryId,
                              vehiclePlate: driver.vehiclePlate,
                            );
                            if (!started && context.mounted) {
                              ScaffoldMessenger.of(context).showSnackBar(
                                const SnackBar(
                                  content: Text(
                                    'No se pudo iniciar el GPS: revisa el permiso de ubicación.',
                                  ),
                                ),
                              );
                            }
                          } else {
                            await BackgroundGpsService.stop();
                          }
                        },
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),

          // Driver app disabled (subscription unpaid / administrative block)
          if (driverAsync.valueOrNull case final driver?
              when !driver.accessEnabled)
            Positioned(
              top: MediaQuery.of(context).padding.top + 92,
              left: 16,
              right: 16,
              child: AccessBlockedCard(driver: driver),
            ),

          // Bottom panel
          Positioned(
            bottom: 0,
            left: 0,
            right: 0,
            child: SafeArea(
              top: false,
              child: Container(
                margin: const EdgeInsets.all(16),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    // Pico y placa (Quito) alert for today
                    if (driverAsync.valueOrNull?.accessEnabled ?? false)
                      const PicoPlacaBanner(),
                    // Private rides (on demand + scheduled)
                    if (driverAsync.valueOrNull?.accessEnabled ?? false)
                      const DriverPromotionsCard(),
                    if (driverAsync.valueOrNull?.accessEnabled ?? false)
                      const AdBanner(
                        placement: 'DRIVER_HOME',
                        padding: EdgeInsets.only(bottom: 12),
                      ),
                    if (driverAsync.valueOrNull?.accessEnabled ?? false) ...[
                      _PrivateRidesCard(isOnline: isOnline),
                      const SizedBox(height: 12),
                    ],

                    // Earnings today
                    statusAsync.when(
                      data: (status) => Row(
                        children: [
                          Expanded(
                            child: _StatCard(
                              label: 'Ganado hoy',
                              value:
                                  '\$${status.earningsToday.toStringAsFixed(2)}',
                              icon: Icons.payments_rounded,
                              gradient: AppColors.primaryGradient,
                              foreground: AppColors.white,
                              shadowColor: AppColors.primary,
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: _StatCard(
                              label: 'Viajes hoy',
                              value: '${status.tripsToday}',
                              icon: Icons.directions_bus_rounded,
                              gradient: AppColors.warmGradient,
                              foreground: AppColors.onAccent,
                              shadowColor: AppColors.accentDark,
                            ),
                          ),
                        ],
                      ),
                      loading: () => const Card(
                        margin: EdgeInsets.zero,
                        child: Padding(
                          padding: EdgeInsets.all(24),
                          child: Center(child: CircularProgressIndicator()),
                        ),
                      ),
                      error: (_, __) => const SizedBox.shrink(),
                    ),
                    const SizedBox(height: 12),

                    // Next trip card
                    nextTripAsync.when(
                      data: (nextTrip) {
                        if (nextTrip == null) {
                          return const Card(
                            margin: EdgeInsets.zero,
                            child: Padding(
                              padding: EdgeInsets.all(16),
                              child: Row(
                                children: [
                                  IconChip(
                                    icon: Icons.event_busy_rounded,
                                    color: AppColors.secondary,
                                  ),
                                  SizedBox(width: 12),
                                  Expanded(
                                    child: Text(
                                      'Sin viajes programados',
                                      style: TextStyle(
                                        fontWeight: FontWeight.w600,
                                        color: AppColors.textMuted,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          );
                        }

                        return Card(
                          margin: EdgeInsets.zero,
                          clipBehavior: Clip.antiAlias,
                          child: InkWell(
                            onTap: () => context
                                .push('/trip/${nextTrip.tripInstanceId}'),
                            child: IntrinsicHeight(
                              child: Row(
                                crossAxisAlignment: CrossAxisAlignment.stretch,
                                children: [
                                  Container(
                                    width: 6,
                                    decoration: const BoxDecoration(
                                      gradient: LinearGradient(
                                        begin: Alignment.topCenter,
                                        end: Alignment.bottomCenter,
                                        colors: [
                                          AppColors.primaryBright,
                                          AppColors.secondary,
                                        ],
                                      ),
                                    ),
                                  ),
                                  Expanded(
                                    child: Padding(
                                      padding: const EdgeInsets.all(16),
                                      child: _NextTripContent(
                                        departureTime: nextTrip.departureTime,
                                        routeName: nextTrip.routeName,
                                        details: [
                                          if (nextTrip.departureDate != null)
                                            nextTrip.departureDate!,
                                          '${nextTrip.passengerCount}/${nextTrip.totalSeats} pasajeros',
                                          if (nextTrip
                                              .boardingStopName.isNotEmpty)
                                            nextTrip.boardingStopName,
                                        ].join(' · '),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        );
                      },
                      loading: () => const SizedBox.shrink(),
                      error: (_, __) => const SizedBox.shrink(),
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

class _NextTripContent extends StatelessWidget {
  const _NextTripContent({
    required this.departureTime,
    required this.routeName,
    required this.details,
  });

  final String departureTime;
  final String routeName;
  final String details;

  @override
  Widget build(BuildContext context) {
    final textTheme = Theme.of(context).textTheme;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            const IconChip(
              icon: Icons.directions_bus_rounded,
              size: 36,
              iconSize: 20,
            ),
            const SizedBox(width: 10),
            Text(
              'Siguiente viaje',
              style: textTheme.labelLarge?.copyWith(
                color: AppColors.primary,
                fontWeight: FontWeight.w700,
              ),
            ),
            const Spacer(),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: BoxDecoration(
                color: AppColors.accentContainer,
                borderRadius: BorderRadius.circular(12),
              ),
              child: Text(
                departureTime,
                style: textTheme.titleMedium?.copyWith(
                  fontWeight: FontWeight.w800,
                  color: AppColors.onAccent,
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        Text(
          routeName,
          style: textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
        ),
        const SizedBox(height: 4),
        Text(
          details,
          style: const TextStyle(color: AppColors.textMuted),
        ),
      ],
    );
  }
}

class _DriverAvatar extends StatelessWidget {
  const _DriverAvatar({required this.isOnline, required this.child});

  final bool isOnline;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return AnimatedContainer(
      duration: const Duration(milliseconds: 300),
      padding: const EdgeInsets.all(2.5),
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        color: isOnline ? AppColors.primaryBright : AppColors.outline,
      ),
      child: Container(
        width: 42,
        height: 42,
        alignment: Alignment.center,
        decoration: const BoxDecoration(
          shape: BoxShape.circle,
          gradient: AppColors.heroGradient,
        ),
        child: child,
      ),
    );
  }
}

class _OnlineToggle extends StatelessWidget {
  const _OnlineToggle({
    required this.isOnline,
    required this.isLoading,
    required this.onToggle,
  });

  final bool isOnline;
  final bool isLoading;
  final VoidCallback onToggle;

  @override
  Widget build(BuildContext context) {
    final color = isOnline ? AppColors.online : AppColors.offline;

    return Semantics(
      button: true,
      toggled: isOnline,
      child: GestureDetector(
        onTap: isLoading ? null : onToggle,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 300),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
          decoration: BoxDecoration(
            color: color,
            borderRadius: BorderRadius.circular(24),
            boxShadow: [
              BoxShadow(
                color: color.withValues(alpha: 0.4),
                blurRadius: 12,
                offset: const Offset(0, 4),
              ),
            ],
          ),
          child: isLoading
              ? const SizedBox(
                  width: 20,
                  height: 20,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: Colors.white,
                  ),
                )
              : Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      isOnline
                          ? Icons.power_settings_new_rounded
                          : Icons.play_arrow_rounded,
                      color: Colors.white,
                      size: 18,
                    ),
                    const SizedBox(width: 6),
                    Text(
                      isOnline ? 'EN LÍNEA' : 'CONECTAR',
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.w800,
                        fontSize: 13,
                        letterSpacing: 0.5,
                      ),
                    ),
                  ],
                ),
        ),
      ),
    );
  }
}

class _StatCard extends StatelessWidget {
  const _StatCard({
    required this.label,
    required this.value,
    required this.icon,
    required this.gradient,
    required this.foreground,
    required this.shadowColor,
  });

  final String label;
  final String value;
  final IconData icon;
  final Gradient gradient;
  final Color foreground;
  final Color shadowColor;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        gradient: gradient,
        borderRadius: BorderRadius.circular(18),
        boxShadow: AppColors.softShadow(shadowColor),
      ),
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: foreground.withValues(alpha: 0.16),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Icon(icon, color: foreground),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    value,
                    style: TextStyle(
                      color: foreground,
                      fontSize: 20,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ),
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    color: foreground.withValues(alpha: 0.85),
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Private rides summary: ride under way, scheduled rides taken / available.
class _PrivateRidesCard extends ConsumerWidget {
  const _PrivateRidesCard({required this.isOnline});

  final bool isOnline;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final active = ref.watch(activePrivateTripProvider).valueOrNull;
    final available = ref.watch(availableScheduledProvider).valueOrNull;
    final mine = ref.watch(myScheduledProvider).valueOrNull;
    final offers = ref.watch(pendingOffersProvider).valueOrNull ?? const [];

    final String title;
    final String subtitle;
    if (offers.isNotEmpty && active == null) {
      title = '¡Te solicitan una carrera ahora!';
      subtitle = '${offers.first.pickupAddress} · toca para verla';
    } else if (active != null) {
      title = 'Tienes una carrera en curso';
      subtitle = active.originAddress;
    } else {
      title = 'Carreras privadas';
      final parts = <String>[
        if (available != null)
          '${available.length} programada(s) disponible(s)',
        if (mine != null && mine.isNotEmpty) '${mine.length} tomada(s)',
      ];
      subtitle = [
        isOnline
            ? 'En línea: las inmediatas te aparecen solas'
            : 'Conéctate para recibir carreras inmediatas',
        if (parts.isNotEmpty) parts.join(' · '),
      ].join('\n');
    }

    return Card(
      margin: EdgeInsets.zero,
      color: active != null ? AppColors.primaryContainer : null,
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () async {
          if (offers.isNotEmpty && active == null) {
            await context.push(
              '/private-ride/${offers.first.offerId}',
              extra: offers.first,
            );
          } else if (active != null) {
            await context.push('/private-ride/trip/${active.requestId}');
          } else {
            await context.push('/private-rides');
          }
          ref.invalidate(activePrivateTripProvider);
          ref.invalidate(availableScheduledProvider);
          ref.invalidate(myScheduledProvider);
        },
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              IconChip(
                icon: active != null
                    ? Icons.local_taxi
                    : Icons.event_note_rounded,
                color: active != null ? AppColors.primary : AppColors.sky,
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      title,
                      style: const TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 15,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      subtitle,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 12.5,
                        color: AppColors.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right_rounded),
            ],
          ),
        ),
      ),
    );
  }
}
