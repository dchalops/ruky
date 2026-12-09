import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import '../../../../shared/services/background_gps_service.dart';
import '../../../../shared/widgets/map_widget.dart';
import '../../../auth_driver/presentation/providers/auth_driver_provider.dart';
import '../../domain/entities/trip_instance.dart';
import '../providers/trip_execution_provider.dart';
import '../widgets/passenger_card_widget.dart';

class TripExecutionPage extends ConsumerStatefulWidget {
  const TripExecutionPage({super.key, required this.tripId});

  final String tripId;

  @override
  ConsumerState<TripExecutionPage> createState() => _TripExecutionPageState();
}

class _TripExecutionPageState extends ConsumerState<TripExecutionPage> {
  @override
  void initState() {
    super.initState();
    WakelockPlus.enable();
    Future.microtask(
      () => ref.read(tripExecutionProvider.notifier).loadTrip(widget.tripId),
    );
  }

  @override
  void dispose() {
    WakelockPlus.disable();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(tripExecutionProvider);

    ref.listen(tripExecutionProvider, (prev, next) {
      // Route already under way (app reopened, another phone…): tie the GPS
      // pings to this trip so the passengers see the car on their map.
      if (next is TripExecutionActive &&
          next.trip.isInProgress &&
          !(prev is TripExecutionActive && prev.trip.isInProgress)) {
        BackgroundGpsService.updateTrip(tripInstanceId: widget.tripId);
      }
      if (next is TripExecutionCompleted) {
        BackgroundGpsService.updateTrip(tripInstanceId: null);
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Viaje completado')),
        );
        context.go('/home');
      } else if (next is TripExecutionActive && next.actionError != null) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(next.actionError!)),
        );
      }
    });

    return Scaffold(
      body: switch (state) {
        TripExecutionLoading() => const Center(
            child: CircularProgressIndicator(),
          ),
        TripExecutionError(message: final msg) => Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('Error: $msg'),
                const SizedBox(height: 16),
                ElevatedButton(
                  onPressed: () => ref
                      .read(tripExecutionProvider.notifier)
                      .loadTrip(widget.tripId),
                  child: const Text('Reintentar'),
                ),
              ],
            ),
          ),
        TripExecutionActive(trip: final trip, busy: final busy) =>
          _TripActiveView(
            trip: trip,
            tripId: widget.tripId,
            busy: busy,
          ),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _TripActiveView extends ConsumerWidget {
  const _TripActiveView({
    required this.trip,
    required this.tripId,
    this.busy = false,
  });

  final TripInstance trip;
  final String tripId;
  final bool busy;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final currentStop = trip.currentStop;
    final notifier = ref.read(tripExecutionProvider.notifier);

    // Passengers whose boarding at the current stop is not resolved yet.
    bool waitsHere(TripPassenger p) =>
        p.boardingStopId == currentStop?.id &&
        (p.isConfirmed || p.isPendingPayment);
    final waitingHere = trip.passengers.where(waitsHere).length;

    final boardedCount = trip.passengers.where((p) => p.isBoarded).length;
    final totalPassengers = trip.passengers.where((p) => !p.isNoShow).length;

    return Stack(
      children: [
        // Fullscreen map
        MapWidget2(
          key: const ValueKey('trip_map'),
          initialLat: currentStop?.lat ?? -0.1807,
          initialLng: currentStop?.lng ?? -78.4678,
          initialZoom: 15,
          followCenter: true,
          fitToContent: currentStop == null,
          centerOnMyLocation: false,
          markers: [
            for (final stop in trip.stops)
              MapMarker(
                lat: stop.lat,
                lng: stop.lng,
                label: stop.name,
                kind: stop.id == currentStop?.id
                    ? MapMarkerKind.currentStop
                    : MapMarkerKind.stop,
              ),
          ],
          polylines: [
            if (trip.stops.length >= 2)
              MapPolyline.fromLatLngs(
                trip.stops.map((s) => (s.lat, s.lng)),
              ),
          ],
        ),

        // Top action bar
        Positioned(
          top: 0,
          left: 0,
          right: 0,
          child: SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Row(
                children: [
                  // Back button
                  CircleAvatar(
                    backgroundColor: Colors.white,
                    child: IconButton(
                      icon: const Icon(Icons.arrow_back),
                      onPressed: () => context.pop(),
                    ),
                  ),
                  const Spacer(),
                  // Navigate to Waze
                  if (currentStop != null)
                    CircleAvatar(
                      backgroundColor: Colors.white,
                      child: IconButton(
                        icon: const Icon(Icons.navigation),
                        onPressed: () => _openNavigation(
                          currentStop.lat,
                          currentStop.lng,
                        ),
                      ),
                    ),
                ],
              ),
            ),
          ),
        ),

        // Bottom draggable sheet
        DraggableScrollableSheet(
          initialChildSize: 0.35,
          minChildSize: 0.15,
          maxChildSize: 0.85,
          builder: (context, scrollController) {
            return Container(
              decoration: const BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
                boxShadow: [
                  BoxShadow(color: Colors.black26, blurRadius: 10),
                ],
              ),
              child: ListView(
                controller: scrollController,
                padding: const EdgeInsets.all(16),
                children: [
                  // Handle
                  Center(
                    child: Container(
                      width: 40,
                      height: 4,
                      decoration: BoxDecoration(
                        color: Colors.grey[300],
                        borderRadius: BorderRadius.circular(2),
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),

                  // Trip info header
                  Row(
                    children: [
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              trip.routeName,
                              style: Theme.of(context)
                                  .textTheme
                                  .titleMedium
                                  ?.copyWith(fontWeight: FontWeight.bold),
                            ),
                            Text(
                              '$boardedCount/$totalPassengers pasajeros a bordo',
                              style: TextStyle(color: Colors.grey[600]),
                            ),
                          ],
                        ),
                      ),
                      // Trip status chip
                      Chip(
                        label: Text(
                          _statusLabel(trip.status),
                          style: const TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        backgroundColor: trip.isInProgress
                            ? Colors.green.withValues(alpha: 0.1)
                            : Colors.blue.withValues(alpha: 0.1),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),

                  // Current stop
                  if (currentStop != null) ...[
                    Container(
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: Colors.green.withValues(alpha: 0.05),
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(
                          color: Colors.green.withValues(alpha: 0.3),
                        ),
                      ),
                      child: Row(
                        children: [
                          const Icon(Icons.location_on, color: Colors.green),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'Parada actual: ${currentStop.name}',
                              style: const TextStyle(
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 12),
                  ],

                  if (!trip.stopsAvailable)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: Text(
                        'No se pudo cargar el detalle de paradas. '
                        'Se muestran solo las paradas de las reservas.',
                        style:
                            TextStyle(color: Colors.orange[800], fontSize: 12),
                      ),
                    ),

                  // Action buttons
                  if (trip.canStart)
                    ElevatedButton.icon(
                      onPressed: busy
                          ? null
                          : () async {
                              final driver =
                                  ref.read(currentDriverProvider).value;
                              if (driver != null) {
                                await BackgroundGpsService.updateTrip(
                                  tripInstanceId: tripId,
                                );
                              }
                              ref
                                  .read(tripExecutionProvider.notifier)
                                  .startTrip(tripId);
                            },
                      icon: const Icon(Icons.play_arrow),
                      label: const Text('Iniciar viaje'),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: Colors.green,
                        foregroundColor: Colors.white,
                        minimumSize: const Size(double.infinity, 48),
                      ),
                    ),

                  if (trip.isInProgress) ...[
                    // Arrive at / depart from the current stop
                    if (currentStop != null && !currentStop.isArrived)
                      ElevatedButton.icon(
                        onPressed: busy
                            ? null
                            : () =>
                                notifier.arriveAtStop(tripId, currentStop.id),
                        icon: const Icon(Icons.pin_drop),
                        label: Text('Llegué a ${currentStop.name}'),
                        style: ElevatedButton.styleFrom(
                          minimumSize: const Size(double.infinity, 48),
                        ),
                      ),
                    if (currentStop != null && currentStop.isArrived) ...[
                      if (waitingHere > 0)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: Text(
                            '$waitingHere pasajero(s) por abordar o marcar '
                            'como no presentado (espera mínima '
                            '${trip.noShowWaitMinutes} min).',
                            style: TextStyle(color: Colors.grey[700]),
                          ),
                        ),
                      ElevatedButton.icon(
                        onPressed: busy
                            ? null
                            : () => notifier.departStop(tripId, currentStop.id),
                        icon: const Icon(Icons.directions_car),
                        label: Text('Salir de ${currentStop.name}'),
                        style: ElevatedButton.styleFrom(
                          minimumSize: const Size(double.infinity, 48),
                        ),
                      ),
                    ],
                    const SizedBox(height: 8),

                    // Complete trip
                    OutlinedButton.icon(
                      onPressed:
                          busy ? null : () => _confirmComplete(context, ref),
                      icon: const Icon(Icons.flag),
                      label: const Text('Finalizar viaje'),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.red,
                        minimumSize: const Size(double.infinity, 48),
                      ),
                    ),
                  ],

                  const SizedBox(height: 16),
                  const Divider(),
                  const SizedBox(height: 8),

                  // Passengers header
                  Text(
                    'Pasajeros (${trip.passengers.length})',
                    style: Theme.of(context)
                        .textTheme
                        .titleSmall
                        ?.copyWith(fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 8),

                  // Passenger list
                  ...trip.passengers.map(
                    (p) => PassengerCardWidget(
                      passenger: p,
                      currentStopId: currentStop?.id,
                      noShowWaitMinutes: trip.noShowWaitMinutes,
                      enabled: trip.isInProgress && !busy,
                      onBoard: () =>
                          notifier.boardPassenger(tripId, p.bookingId),
                      onNoShow: () => _confirmNoShow(
                        context,
                        ref,
                        p,
                      ),
                    ),
                  ),

                  const SizedBox(height: 16),

                  // All stops
                  Text(
                    'Paradas',
                    style: Theme.of(context)
                        .textTheme
                        .titleSmall
                        ?.copyWith(fontWeight: FontWeight.bold),
                  ),
                  const SizedBox(height: 8),
                  ...trip.stops.asMap().entries.map(
                    (entry) {
                      final stop = entry.value;
                      final isCurrent = trip.currentStopIndex == entry.key;
                      return ListTile(
                        dense: true,
                        leading: Icon(
                          stop.isDeparted
                              ? Icons.check_circle
                              : isCurrent
                                  ? Icons.radio_button_checked
                                  : Icons.radio_button_off,
                          color: stop.isDeparted || isCurrent
                              ? Colors.green
                              : Colors.grey,
                          size: 20,
                        ),
                        title: Text(stop.name),
                        trailing: stop.boardingCount != null
                            ? Text(
                                '+${stop.boardingCount} / -${stop.alightingCount ?? 0}',
                                style: const TextStyle(fontSize: 12),
                              )
                            : null,
                      );
                    },
                  ),
                ],
              ),
            );
          },
        ),
      ],
    );
  }

  static String _statusLabel(String status) => switch (status) {
        'IN_PROGRESS' => 'EN CURSO',
        'LOCKED' => 'LISTO PARA INICIAR',
        'COMPLETED' => 'COMPLETADO',
        'CANCELLED' => 'CANCELADO',
        _ => 'PROGRAMADO',
      };

  void _confirmNoShow(
    BuildContext context,
    WidgetRef ref,
    TripPassenger passenger,
  ) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Marcar como no presentado'),
        content: Text(
          '¿${passenger.passengerName} no se presentó en la parada?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancelar'),
          ),
          ElevatedButton(
            onPressed: () {
              Navigator.pop(ctx);
              ref
                  .read(tripExecutionProvider.notifier)
                  .markNoShow(tripId, passenger.bookingId);
            },
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.red,
              foregroundColor: Colors.white,
            ),
            child: const Text('Confirmar'),
          ),
        ],
      ),
    );
  }

  void _confirmComplete(BuildContext context, WidgetRef ref) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Finalizar viaje'),
        content: const Text('¿Estás seguro de finalizar este viaje?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancelar'),
          ),
          ElevatedButton(
            onPressed: () {
              Navigator.pop(ctx);
              ref.read(tripExecutionProvider.notifier).completeTrip(tripId);
            },
            child: const Text('Finalizar'),
          ),
        ],
      ),
    );
  }

  Future<void> _openNavigation(double lat, double lng) async {
    // Try Waze first, then Google Maps
    final wazeUrl = Uri.parse('waze://?ll=$lat,$lng&navigate=yes');
    final googleUrl = Uri.parse(
      'google.navigation:q=$lat,$lng&mode=d',
    );
    final webUrl = Uri.parse(
      'https://www.google.com/maps/dir/?api=1&destination=$lat,$lng',
    );

    if (await canLaunchUrl(wazeUrl)) {
      await launchUrl(wazeUrl, mode: LaunchMode.externalApplication);
    } else if (await canLaunchUrl(googleUrl)) {
      await launchUrl(googleUrl, mode: LaunchMode.externalApplication);
    } else {
      await launchUrl(webUrl, mode: LaunchMode.externalApplication);
    }
  }
}
