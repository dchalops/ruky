import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import '../../../../shared/services/background_gps_service.dart';
import '../../../../shared/widgets/map_widget.dart';
import '../../domain/entities/private_trip.dart';
import '../providers/private_ride_provider.dart';

class PrivateRideTripPage extends ConsumerStatefulWidget {
  const PrivateRideTripPage({super.key, required this.requestId});

  final String requestId;

  @override
  ConsumerState<PrivateRideTripPage> createState() =>
      _PrivateRideTripPageState();
}

class _PrivateRideTripPageState extends ConsumerState<PrivateRideTripPage> {
  Timer? _waitTimer;
  int _waitSeconds = 0;

  @override
  void initState() {
    super.initState();
    WakelockPlus.enable();

    // Load trip if we're entering this page fresh (e.g. from notification).
    Future.microtask(() {
      final currentState = ref.read(privateRideDriverStateProvider);
      if (currentState is PrivateRideIdle || currentState is PrivateRideError) {
        ref
            .read(privateRideDriverStateProvider.notifier)
            .loadTrip(widget.requestId);
      }
    });
  }

  @override
  void dispose() {
    _waitTimer?.cancel();
    WakelockPlus.disable();
    super.dispose();
  }

  void _startWaitTimer() {
    _waitTimer?.cancel();
    _waitSeconds = 0;
    _waitTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      setState(() => _waitSeconds++);
    });
  }

  String _formatWaitTime(int seconds) {
    final m = (seconds ~/ 60).toString().padLeft(2, '0');
    final s = (seconds % 60).toString().padLeft(2, '0');
    return '$m:$s';
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(privateRideDriverStateProvider);

    // Listen for state transitions.
    ref.listen(privateRideDriverStateProvider, (prev, next) {
      if (next is PrivateRideAtPickup && prev is! PrivateRideAtPickup) {
        _startWaitTimer();
      }
      if (next is PrivateRideOnTrip && prev is! PrivateRideOnTrip) {
        _waitTimer?.cancel();
        // Start GPS tracking for the dispatch trip.
        BackgroundGpsService.updateTrip(
          tripInstanceId: 'private-${widget.requestId}',
        );
      }
      if (next is PrivateRideCompleted) {
        BackgroundGpsService.updateTrip(tripInstanceId: null);
      }
      if (next is PrivateRideCancelled) {
        BackgroundGpsService.updateTrip(tripInstanceId: null);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Viaje cancelado: ${next.reason}')),
        );
      }
      // Destination changed toast.
      if (next is PrivateRideOnTrip && prev is PrivateRideOnTrip) {
        if (next.trip.destAddress != prev.trip.destAddress) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text('Destino cambiado por el pasajero'),
              backgroundColor: Colors.orange,
            ),
          );
        }
      }
    });

    // Determine which trip data to show.
    PrivateTrip? trip;
    String statusLabel = '';
    if (state is PrivateRideAccepted) {
      trip = state.trip;
      statusLabel = 'EN CAMINO';
    } else if (state is PrivateRideAtPickup) {
      trip = state.trip;
      statusLabel = 'EN EL PUNTO';
    } else if (state is PrivateRideOnTrip) {
      trip = state.trip;
      statusLabel = 'EN VIAJE';
    } else if (state is PrivateRideCompleted) {
      trip = state.trip;
      statusLabel = 'COMPLETADO';
    } else if (state is PrivateRideCancelled) {
      return _CancelledView(reason: state.reason);
    } else if (state is PrivateRideError) {
      return _ErrorView(
        message: state.message,
        onRetry: () => ref
            .read(privateRideDriverStateProvider.notifier)
            .loadTrip(widget.requestId),
      );
    }

    if (trip == null) {
      return const Scaffold(
        body: Center(child: CircularProgressIndicator()),
      );
    }

    // Map target coordinates depend on state.
    final double targetLat;
    final double targetLng;
    if (state is PrivateRideOnTrip || state is PrivateRideCompleted) {
      targetLat = trip.destLat;
      targetLng = trip.destLng;
    } else {
      targetLat = trip.pickupLat;
      targetLng = trip.pickupLng;
    }

    return Scaffold(
      body: Stack(
        children: [
          // Full-screen map
          MapWidget2(
            key: ValueKey('private_trip_map_$targetLat$targetLng'),
            initialLat: targetLat,
            initialLng: targetLng,
            initialZoom: 15,
            centerOnMyLocation: false,
            markers: [
              MapMarker(
                lat: trip.pickupLat,
                lng: trip.pickupLng,
                kind: MapMarkerKind.origin,
              ),
              MapMarker(
                lat: trip.destLat,
                lng: trip.destLng,
                kind: MapMarkerKind.destination,
              ),
            ],
          ),

          // Top bar
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: SafeArea(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Row(
                  children: [
                    // Status chip
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 6,
                      ),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(20),
                        boxShadow: const [
                          BoxShadow(color: Colors.black12, blurRadius: 4),
                        ],
                      ),
                      child: Text(
                        statusLabel,
                        style: TextStyle(
                          fontWeight: FontWeight.bold,
                          fontSize: 12,
                          color: _statusColor(state),
                        ),
                      ),
                    ),
                    const Spacer(),
                    // Chat with the passenger
                    if (state is! PrivateRideCompleted) ...[
                      CircleAvatar(
                        backgroundColor: Colors.white,
                        child: IconButton(
                          tooltip: 'Chat con el pasajero',
                          icon: const Icon(Icons.chat_bubble_outline),
                          onPressed: () =>
                              context.push('/chat/ride/${widget.requestId}'),
                        ),
                      ),
                      const SizedBox(width: 8),
                    ],
                    // Navigation button
                    if (state is! PrivateRideCompleted)
                      CircleAvatar(
                        backgroundColor: Colors.white,
                        child: IconButton(
                          icon: const Icon(Icons.navigation),
                          onPressed: () =>
                              _openNavigation(targetLat, targetLng),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),

          // Bottom draggable sheet
          DraggableScrollableSheet(
            initialChildSize: 0.30,
            minChildSize: 0.15,
            maxChildSize: 0.70,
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

                    // State-specific content
                    _buildStateContent(state, trip!),
                  ],
                ),
              );
            },
          ),
        ],
      ),
    );
  }

  Widget _buildStateContent(PrivateRideDriverState state, PrivateTrip trip) {
    return switch (state) {
      PrivateRideAccepted() => _DriverOnWayContent(
          trip: trip,
          onArrive: () => ref
              .read(privateRideDriverStateProvider.notifier)
              .arriveAtPickup(trip.requestId),
          onCancel: () => _showCancelDialog(trip.requestId),
        ),
      PrivateRideAtPickup() => _DriverArrivedContent(
          trip: trip,
          waitTime: _formatWaitTime(_waitSeconds),
          onStartTrip: () => ref
              .read(privateRideDriverStateProvider.notifier)
              .startTrip(trip.requestId),
        ),
      PrivateRideOnTrip() => _OnTripContent(
          trip: trip,
          onComplete: () => ref
              .read(privateRideDriverStateProvider.notifier)
              .completeTrip(trip.requestId),
        ),
      PrivateRideCompleted() => _CompletedContent(
          trip: trip,
          onGoHome: () => context.go('/home'),
        ),
      _ => const SizedBox.shrink(),
    };
  }

  void _showCancelDialog(String requestId) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Cancelar viaje'),
        content: const Text(
          'Cancelar viajes frecuentemente puede afectar tu calificación. ¿Deseas continuar?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('No'),
          ),
          ElevatedButton(
            onPressed: () {
              Navigator.pop(ctx);
              ref
                  .read(privateRideDriverStateProvider.notifier)
                  .cancelTrip(requestId, reason: 'DRIVER_CANCELLED');
              context.go('/home');
            },
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.red,
              foregroundColor: Colors.white,
            ),
            child: const Text('Si, cancelar'),
          ),
        ],
      ),
    );
  }

  Color _statusColor(PrivateRideDriverState state) {
    return switch (state) {
      PrivateRideAccepted() => Colors.blue,
      PrivateRideAtPickup() => Colors.orange,
      PrivateRideOnTrip() => Colors.green,
      PrivateRideCompleted() => Colors.teal,
      _ => Colors.grey,
    };
  }

  Future<void> _openNavigation(double lat, double lng) async {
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

// ---------------------------------------------------------------------------
// DRIVER_ON_WAY content
// ---------------------------------------------------------------------------

class _DriverOnWayContent extends StatelessWidget {
  const _DriverOnWayContent({
    required this.trip,
    required this.onArrive,
    required this.onCancel,
  });

  final PrivateTrip trip;
  final VoidCallback onArrive;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Navegue al punto de recogida',
          style: Theme.of(context)
              .textTheme
              .titleMedium
              ?.copyWith(fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 12),

        // Passenger info
        _PassengerInfo(trip: trip),
        const SizedBox(height: 12),

        // Pickup address
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: Colors.green.withValues(alpha: 0.05),
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: Colors.green.withValues(alpha: 0.3)),
          ),
          child: Row(
            children: [
              const Icon(Icons.trip_origin, color: Colors.green),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  trip.pickupAddress,
                  style: const TextStyle(fontWeight: FontWeight.w600),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),

        // Arrive button
        ElevatedButton.icon(
          onPressed: onArrive,
          icon: const Icon(Icons.pin_drop),
          label: const Text('Llegue'),
          style: ElevatedButton.styleFrom(
            backgroundColor: Colors.green,
            foregroundColor: Colors.white,
            minimumSize: const Size(double.infinity, 48),
          ),
        ),
        const SizedBox(height: 8),

        // Cancel button
        OutlinedButton.icon(
          onPressed: onCancel,
          icon: const Icon(Icons.close),
          label: const Text('Cancelar viaje'),
          style: OutlinedButton.styleFrom(
            foregroundColor: Colors.red,
            minimumSize: const Size(double.infinity, 48),
          ),
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// DRIVER_ARRIVED content
// ---------------------------------------------------------------------------

class _DriverArrivedContent extends StatelessWidget {
  const _DriverArrivedContent({
    required this.trip,
    required this.waitTime,
    required this.onStartTrip,
  });

  final PrivateTrip trip;
  final String waitTime;
  final VoidCallback onStartTrip;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Esperando al pasajero',
          style: Theme.of(context)
              .textTheme
              .titleMedium
              ?.copyWith(fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 4),
        Text(
          'Tiempo de espera: $waitTime',
          style: TextStyle(color: Colors.grey[600], fontSize: 14),
        ),
        const SizedBox(height: 16),

        _PassengerInfo(trip: trip),
        const SizedBox(height: 16),

        // Start trip button
        ElevatedButton.icon(
          onPressed: onStartTrip,
          icon: const Icon(Icons.play_arrow),
          label: const Text('Iniciar viaje'),
          style: ElevatedButton.styleFrom(
            backgroundColor: Colors.green,
            foregroundColor: Colors.white,
            minimumSize: const Size(double.infinity, 52),
          ),
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// ON_TRIP content
// ---------------------------------------------------------------------------

class _OnTripContent extends StatelessWidget {
  const _OnTripContent({
    required this.trip,
    required this.onComplete,
  });

  final PrivateTrip trip;
  final VoidCallback onComplete;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'En viaje',
          style: Theme.of(context)
              .textTheme
              .titleMedium
              ?.copyWith(fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 12),

        // Destination
        Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: Colors.red.withValues(alpha: 0.05),
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: Colors.red.withValues(alpha: 0.3)),
          ),
          child: Row(
            children: [
              const Icon(Icons.location_on, color: Colors.red),
              const SizedBox(width: 8),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Destino',
                      style: TextStyle(fontSize: 11, color: Colors.grey),
                    ),
                    Text(
                      trip.destAddress,
                      style: const TextStyle(fontWeight: FontWeight.w600),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),

        // Fare info
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(Icons.attach_money, color: Colors.green),
            Text(
              '\$${trip.fare.toStringAsFixed(2)}',
              style: const TextStyle(
                fontSize: 22,
                fontWeight: FontWeight.bold,
              ),
            ),
          ],
        ),
        const SizedBox(height: 16),

        // Complete trip button
        ElevatedButton.icon(
          onPressed: () => _confirmComplete(context),
          icon: const Icon(Icons.flag),
          label: const Text('Completar viaje'),
          style: ElevatedButton.styleFrom(
            backgroundColor: Colors.teal,
            foregroundColor: Colors.white,
            minimumSize: const Size(double.infinity, 52),
          ),
        ),
      ],
    );
  }

  void _confirmComplete(BuildContext context) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Completar viaje'),
        content: const Text('¿Has llegado al destino y deseas finalizar?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('No'),
          ),
          ElevatedButton(
            onPressed: () {
              Navigator.pop(ctx);
              onComplete();
            },
            child: const Text('Completar'),
          ),
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// COMPLETED content
// ---------------------------------------------------------------------------

class _CompletedContent extends StatelessWidget {
  const _CompletedContent({
    required this.trip,
    required this.onGoHome,
  });

  final PrivateTrip trip;
  final VoidCallback onGoHome;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        const Icon(Icons.check_circle, color: Colors.green, size: 56),
        const SizedBox(height: 12),
        Text(
          'Viaje completado',
          style: Theme.of(context)
              .textTheme
              .titleLarge
              ?.copyWith(fontWeight: FontWeight.bold),
        ),
        const SizedBox(height: 16),

        // Fare summary
        Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              children: [
                _SummaryRow(label: 'Pasajero', value: trip.passengerName),
                const Divider(height: 16),
                _SummaryRow(label: 'Origen', value: trip.pickupAddress),
                const Divider(height: 16),
                _SummaryRow(label: 'Destino', value: trip.destAddress),
                const Divider(height: 16),
                _SummaryRow(label: 'Forma de pago', value: trip.paymentLabel),
                const Divider(height: 16),
                _SummaryRow(
                  label: 'Tarifa',
                  value: '\$${trip.fare.toStringAsFixed(2)}',
                  bold: trip.promoDiscount <= 0,
                ),
                if (trip.promoDiscount > 0) ...[
                  const Divider(height: 16),
                  _SummaryRow(
                    label: 'Promoción Ruky (te la pagamos)',
                    value: '−\$${trip.promoDiscount.toStringAsFixed(2)}',
                  ),
                  const Divider(height: 16),
                  _SummaryRow(
                    label: 'Cobra al pasajero',
                    value: '\$${trip.amountToCollect.toStringAsFixed(2)}',
                    bold: true,
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 24),

        ElevatedButton(
          onPressed: onGoHome,
          style: ElevatedButton.styleFrom(
            minimumSize: const Size(double.infinity, 48),
          ),
          child: const Text('Volver al inicio'),
        ),
      ],
    );
  }
}

class _SummaryRow extends StatelessWidget {
  const _SummaryRow({
    required this.label,
    required this.value,
    this.bold = false,
  });

  final String label;
  final String value;
  final bool bold;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(label, style: TextStyle(color: Colors.grey[600])),
        Flexible(
          child: Text(
            value,
            style: TextStyle(
              fontWeight: bold ? FontWeight.bold : FontWeight.normal,
              fontSize: bold ? 18 : 14,
            ),
            textAlign: TextAlign.end,
          ),
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// Shared widgets
// ---------------------------------------------------------------------------

class _PassengerInfo extends StatelessWidget {
  const _PassengerInfo({required this.trip});

  final PrivateTrip trip;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        const CircleAvatar(
          radius: 20,
          child: Icon(Icons.person),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                trip.passengerName,
                style: const TextStyle(
                  fontWeight: FontWeight.bold,
                  fontSize: 16,
                ),
              ),
              if (trip.passengerPhone != null)
                Text(
                  trip.passengerPhone!,
                  style: TextStyle(color: Colors.grey[600], fontSize: 13),
                ),
            ],
          ),
        ),
        if (trip.passengerPhone != null)
          IconButton(
            onPressed: () async {
              final url = Uri.parse('tel:${trip.passengerPhone}');
              if (await canLaunchUrl(url)) {
                await launchUrl(url);
              }
            },
            icon: const Icon(Icons.phone, color: Colors.green),
          ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// Cancelled view
// ---------------------------------------------------------------------------

class _CancelledView extends StatelessWidget {
  const _CancelledView({required this.reason});

  final String reason;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.cancel, color: Colors.red, size: 64),
              const SizedBox(height: 16),
              const Text(
                'Viaje cancelado',
                style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 8),
              Text(
                reason,
                textAlign: TextAlign.center,
                style: TextStyle(color: Colors.grey[600]),
              ),
              const SizedBox(height: 24),
              ElevatedButton(
                onPressed: () => context.go('/home'),
                child: const Text('Volver al inicio'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Error view
// ---------------------------------------------------------------------------

class _ErrorView extends StatelessWidget {
  const _ErrorView({required this.message, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text('Error: $message'),
            const SizedBox(height: 16),
            ElevatedButton(
              onPressed: onRetry,
              child: const Text('Reintentar'),
            ),
          ],
        ),
      ),
    );
  }
}
