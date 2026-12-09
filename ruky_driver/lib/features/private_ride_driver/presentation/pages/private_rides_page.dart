import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/di/providers.dart';
import '../../../../app/theme/app_colors.dart';
import '../../../../core/network/api_exceptions.dart';
import '../../domain/entities/dispatch_offer.dart';
import '../../domain/entities/scheduled_ride.dart';
import '../providers/driver_board_providers.dart';

/// Private rides for the driver: the ride under way, scheduled rides to take
/// in advance and the ones already taken. On-demand offers pop up by
/// themselves while the driver is online (IncomingOfferListener).
class PrivateRidesPage extends ConsumerStatefulWidget {
  const PrivateRidesPage({super.key});

  @override
  ConsumerState<PrivateRidesPage> createState() => _PrivateRidesPageState();
}

class _PrivateRidesPageState extends ConsumerState<PrivateRidesPage> {
  String? _busyId;

  void _refresh() {
    ref.invalidate(availableScheduledProvider);
    ref.invalidate(myScheduledProvider);
    ref.invalidate(activePrivateTripProvider);
  }

  Future<void> _take(ScheduledRide ride) async {
    setState(() => _busyId = ride.requestId);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(dispatchDriverDatasourceProvider).reserve(ride.requestId);
      messenger.showSnackBar(SnackBar(
        content: Text(
          'Carrera tomada: ${ride.whenLabel}. A esa hora te la asignamos; '
          'conéctate unos minutos antes.',
        ),
      ));
    } on Exception catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(apiErrorMessage(e))));
    } finally {
      if (mounted) setState(() => _busyId = null);
      _refresh();
    }
  }

  Future<void> _release(ScheduledRide ride) async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('¿Liberar la carrera?'),
        content: const Text(
          'La carrera vuelve a quedar disponible para otros conductores y '
          'avisamos al pasajero que buscaremos otro conductor.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Volver'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Sí, liberar'),
          ),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    setState(() => _busyId = ride.requestId);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(dispatchDriverDatasourceProvider).release(ride.requestId);
      messenger.showSnackBar(
        const SnackBar(content: Text('Liberaste la carrera.')),
      );
    } on Exception catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(apiErrorMessage(e))));
    } finally {
      if (mounted) setState(() => _busyId = null);
      _refresh();
    }
  }

  @override
  Widget build(BuildContext context) {
    final active = ref.watch(activePrivateTripProvider).valueOrNull;
    final offers = ref.watch(pendingOffersProvider).valueOrNull ?? const [];
    final available = ref.watch(availableScheduledProvider);
    final mine = ref.watch(myScheduledProvider);

    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Carreras privadas'),
          actions: [
            IconButton(
              icon: const Icon(Icons.refresh),
              tooltip: 'Actualizar',
              onPressed: _refresh,
            ),
          ],
          bottom: TabBar(
            tabs: [
              Tab(
                text: 'Disponibles'
                    '${available.valueOrNull != null ? ' (${available.value!.length})' : ''}',
              ),
              Tab(
                text: 'Tomadas'
                    '${mine.valueOrNull != null ? ' (${mine.value!.length})' : ''}',
              ),
            ],
          ),
        ),
        body: Column(
          children: [
            for (final o in offers)
              _OfferBanner(
                offer: o,
                onOpen: () =>
                    context.push('/private-ride/${o.offerId}', extra: o),
              ),
            if (active != null)
              _ActiveTripBanner(
                ride: active,
                onOpen: () =>
                    context.push('/private-ride/trip/${active.requestId}'),
              ),
            const _OnDemandHint(),
            Expanded(
              child: TabBarView(
                children: [
                  _RideList(
                    rides: available,
                    empty: 'No hay carreras programadas disponibles por ahora.',
                    onRefresh: _refresh,
                    itemBuilder: (r) => _RideCard(
                      ride: r,
                      busy: _busyId == r.requestId,
                      actionLabel: 'Tomar carrera',
                      onAction: () => _take(r),
                    ),
                  ),
                  _RideList(
                    rides: mine,
                    empty: 'Aún no tomaste carreras programadas.',
                    onRefresh: _refresh,
                    itemBuilder: (r) => _RideCard(
                      ride: r,
                      busy: _busyId == r.requestId,
                      taken: true,
                      actionLabel: 'Liberar',
                      onAction: () => _release(r),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _OnDemandHint extends StatelessWidget {
  const _OnDemandHint();

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 12, 16, 0),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.skyContainer,
        borderRadius: BorderRadius.circular(14),
      ),
      child: const Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.bolt_rounded, color: AppColors.sky),
          SizedBox(width: 8),
          Expanded(
            child: Text(
              'Carreras inmediatas: mantente EN LÍNEA y te aparecerán solas en '
              'pantalla para aceptarlas (tienes unos segundos). '
              'Programadas: tómalas aquí; a la hora te las asignamos.',
              style: TextStyle(fontSize: 12.5, color: AppColors.textStrong),
            ),
          ),
        ],
      ),
    );
  }
}

/// A ride request offered right now: open it to accept or reject.
class _OfferBanner extends StatelessWidget {
  const _OfferBanner({required this.offer, required this.onOpen});

  final DispatchOffer offer;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final left = offer.expiresAt.difference(DateTime.now()).inSeconds;
    return Material(
      color: AppColors.accentContainer,
      child: ListTile(
        leading:
            const Icon(Icons.notifications_active, color: AppColors.accentDark),
        title: Text(
          'Solicitud de carrera ahora · \$${offer.estimatedFare.toStringAsFixed(2)}',
          style: const TextStyle(fontWeight: FontWeight.w800),
        ),
        subtitle: Text(
          '${offer.pickupAddress}${left > 0 ? ' · vence en $left s' : ''}',
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
        ),
        trailing: FilledButton(onPressed: onOpen, child: const Text('Ver')),
      ),
    );
  }
}

class _ActiveTripBanner extends StatelessWidget {
  const _ActiveTripBanner({required this.ride, required this.onOpen});

  final ScheduledRide ride;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final label = switch (ride.status) {
      'ASSIGNED' => 'Ve a recoger al pasajero',
      'DRIVER_ARRIVED' => 'Estás en el punto de recogida',
      'ON_TRIP' => 'Carrera en curso',
      _ => ride.status,
    };
    return Material(
      color: AppColors.primaryContainer,
      child: ListTile(
        leading: const Icon(Icons.local_taxi, color: AppColors.primary),
        title: Text(
          label,
          style: const TextStyle(fontWeight: FontWeight.w800),
        ),
        subtitle: Text(
          ride.originAddress,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
        trailing: FilledButton(onPressed: onOpen, child: const Text('Abrir')),
      ),
    );
  }
}

class _RideList extends StatelessWidget {
  const _RideList({
    required this.rides,
    required this.empty,
    required this.onRefresh,
    required this.itemBuilder,
  });

  final AsyncValue<List<ScheduledRide>> rides;
  final String empty;
  final VoidCallback onRefresh;
  final Widget Function(ScheduledRide) itemBuilder;

  @override
  Widget build(BuildContext context) {
    return rides.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (e, _) => Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(apiErrorMessage(e), textAlign: TextAlign.center),
              const SizedBox(height: 12),
              OutlinedButton(
                  onPressed: onRefresh, child: const Text('Reintentar')),
            ],
          ),
        ),
      ),
      data: (list) => RefreshIndicator(
        onRefresh: () async => onRefresh(),
        child: list.isEmpty
            ? ListView(
                children: [
                  const SizedBox(height: 80),
                  const Icon(Icons.event_available,
                      size: 48, color: AppColors.textMuted),
                  const SizedBox(height: 12),
                  Text(
                    empty,
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: AppColors.textMuted),
                  ),
                ],
              )
            : ListView(
                padding: const EdgeInsets.all(16),
                children: [for (final r in list) itemBuilder(r)],
              ),
      ),
    );
  }
}

class _RideCard extends StatelessWidget {
  const _RideCard({
    required this.ride,
    required this.busy,
    required this.actionLabel,
    required this.onAction,
    this.taken = false,
  });

  final ScheduledRide ride;
  final bool busy;
  final bool taken;
  final String actionLabel;
  final VoidCallback onAction;

  @override
  Widget build(BuildContext context) {
    final km = ride.distanceKm != null
        ? '${ride.distanceKm!.toStringAsFixed(1)} km'
        : null;
    final minutes = ride.durationSeconds != null
        ? '${(ride.durationSeconds! / 60).round()} min'
        : null;
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                  decoration: BoxDecoration(
                    color: taken
                        ? AppColors.primaryContainer
                        : AppColors.accentContainer,
                    borderRadius: BorderRadius.circular(20),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.event,
                        size: 15,
                        color: taken ? AppColors.primary : AppColors.onAccent,
                      ),
                      const SizedBox(width: 5),
                      Text(
                        ride.whenLabel,
                        style: TextStyle(
                          fontWeight: FontWeight.w800,
                          color: taken ? AppColors.primary : AppColors.onAccent,
                        ),
                      ),
                    ],
                  ),
                ),
                const Spacer(),
                if (ride.fare != null)
                  Text(
                    '\$${ride.fare!.toStringAsFixed(2)}',
                    style: const TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w900,
                      color: AppColors.primary,
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 10),
            _Place(
                icon: Icons.trip_origin,
                color: AppColors.primaryMid,
                text: ride.originAddress),
            const SizedBox(height: 4),
            _Place(
                icon: Icons.place,
                color: AppColors.error,
                text: ride.destAddress),
            if (km != null || minutes != null) ...[
              const SizedBox(height: 6),
              Text(
                [km, minutes].whereType<String>().join(' · '),
                style:
                    const TextStyle(fontSize: 12.5, color: AppColors.textMuted),
              ),
            ],
            const SizedBox(height: 10),
            SizedBox(
              width: double.infinity,
              child: taken
                  ? OutlinedButton(
                      onPressed: busy ? null : onAction,
                      child: Text(busy ? 'Un momento…' : actionLabel),
                    )
                  : FilledButton.icon(
                      onPressed: busy ? null : onAction,
                      icon: const Icon(Icons.check_circle_outline),
                      label: Text(busy ? 'Un momento…' : actionLabel),
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

class _Place extends StatelessWidget {
  const _Place({required this.icon, required this.color, required this.text});

  final IconData icon;
  final Color color;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, size: 16, color: color),
        const SizedBox(width: 6),
        Expanded(
          child: Text(
            text.isEmpty ? '—' : text,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 13.5),
          ),
        ),
      ],
    );
  }
}
