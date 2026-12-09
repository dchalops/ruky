import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:just_audio/just_audio.dart';
import 'package:vibration/vibration.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import '../../../../shared/widgets/map_widget.dart';
import '../../domain/entities/dispatch_offer.dart';
import '../providers/private_ride_provider.dart';

class PrivateRideRequestPage extends ConsumerStatefulWidget {
  const PrivateRideRequestPage({
    super.key,
    required this.offerId,
    required this.offer,
  });

  final String offerId;
  final DispatchOffer offer;

  @override
  ConsumerState<PrivateRideRequestPage> createState() =>
      _PrivateRideRequestPageState();
}

class _PrivateRideRequestPageState extends ConsumerState<PrivateRideRequestPage>
    with SingleTickerProviderStateMixin {
  final _audioPlayer = AudioPlayer();
  late AnimationController _pulseController;
  bool _isResponding = false;

  @override
  void initState() {
    super.initState();
    WakelockPlus.enable();
    _startAlerts();

    _pulseController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1200),
    )..repeat(reverse: true);

    // Feed the offer into the provider to start the countdown.
    Future.microtask(() {
      ref
          .read(privateRideDriverStateProvider.notifier)
          .onOfferReceived(widget.offer);
    });
  }

  Future<void> _startAlerts() async {
    try {
      await _audioPlayer.setAsset('assets/sounds/ride_request.mp3');
      await _audioPlayer.setLoopMode(LoopMode.one);
      await _audioPlayer.play();
    } catch (_) {
      // Sound asset might not exist — non-critical.
    }

    final hasVibrator = await Vibration.hasVibrator();
    if (hasVibrator) {
      Vibration.vibrate(pattern: [0, 500, 200, 500, 200, 500]);
    }
  }

  void _stopAlerts() {
    _audioPlayer.stop();
    Vibration.cancel();
  }

  Future<void> _onAccept() async {
    if (_isResponding) return;
    setState(() => _isResponding = true);
    _stopAlerts();

    await ref
        .read(privateRideDriverStateProvider.notifier)
        .acceptOffer(widget.offerId);

    if (!mounted) return;

    final state = ref.read(privateRideDriverStateProvider);
    if (state is PrivateRideAccepted) {
      context.go('/private-ride/trip/${state.trip.requestId}');
    } else if (state is PrivateRideError) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(state.message)),
      );
      setState(() => _isResponding = false);
    }
  }

  Future<void> _onReject() async {
    if (_isResponding) return;
    setState(() => _isResponding = true);
    _stopAlerts();

    await ref
        .read(privateRideDriverStateProvider.notifier)
        .rejectOffer(widget.offerId);

    if (mounted) context.pop();
  }

  @override
  void dispose() {
    _stopAlerts();
    _audioPlayer.dispose();
    _pulseController.dispose();
    WakelockPlus.disable();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final rideState = ref.watch(privateRideDriverStateProvider);
    final offer = widget.offer;

    int countdown = 20;
    if (rideState is PrivateRideOfferReceived) {
      countdown = rideState.remainingSeconds;
    }

    // Listen for expiration / cancellation.
    ref.listen(privateRideDriverStateProvider, (_, next) {
      if (next is PrivateRideIdle && mounted) {
        _stopAlerts();
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
              content: Text(
                  'La solicitud venció. Si el pasajero sigue esperando, te la volveremos a mostrar.')),
        );
        context.pop();
      }
    });

    return Scaffold(
      backgroundColor: Colors.black,
      body: Stack(
        children: [
          // Background map showing route
          Positioned.fill(
            child: Opacity(
              opacity: 0.35,
              child: MapWidget(
                initialLat: offer.pickupLat,
                initialLng: offer.pickupLng,
                initialZoom: 12.0,
                interactive: false,
                fitToContent: true,
                markers: [
                  MapMarker(
                    lat: offer.pickupLat,
                    lng: offer.pickupLng,
                    kind: MapMarkerKind.origin,
                  ),
                  MapMarker(
                    lat: offer.destLat,
                    lng: offer.destLng,
                    kind: MapMarkerKind.destination,
                  ),
                ],
              ),
            ),
          ),

          // Content overlay
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Column(
                children: [
                  const Spacer(flex: 1),

                  // Countdown timer
                  _CountdownTimer(
                    countdown: countdown,
                    pulseAnimation: _pulseController,
                  ),
                  const SizedBox(height: 24),

                  const Text(
                    'Nueva solicitud de viaje privado',
                    style: TextStyle(
                      color: Colors.white,
                      fontSize: 20,
                      fontWeight: FontWeight.bold,
                    ),
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 20),

                  // Ride info card
                  _RideInfoCard(offer: offer),
                  const SizedBox(height: 24),

                  // ETA badge
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 8,
                    ),
                    decoration: BoxDecoration(
                      color: Colors.blue.withValues(alpha: 0.2),
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(
                          Icons.access_time,
                          color: Colors.blue,
                          size: 16,
                        ),
                        const SizedBox(width: 6),
                        Text(
                          'ETA pickup: ${_formatETA(offer.pickupETASeconds)}',
                          style: const TextStyle(
                            color: Colors.blue,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),

                  const Spacer(flex: 2),

                  // Action buttons
                  Row(
                    children: [
                      Expanded(
                        child: OutlinedButton(
                          onPressed: _isResponding ? null : _onReject,
                          style: OutlinedButton.styleFrom(
                            foregroundColor: Colors.red,
                            side: const BorderSide(color: Colors.red),
                            minimumSize: const Size(0, 56),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12),
                            ),
                          ),
                          child: const Text(
                            'Rechazar',
                            style: TextStyle(fontSize: 16),
                          ),
                        ),
                      ),
                      const SizedBox(width: 16),
                      Expanded(
                        flex: 2,
                        child: ElevatedButton(
                          onPressed: _isResponding ? null : _onAccept,
                          style: ElevatedButton.styleFrom(
                            backgroundColor: Colors.green,
                            foregroundColor: Colors.white,
                            minimumSize: const Size(0, 56),
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(12),
                            ),
                          ),
                          child: _isResponding
                              ? const SizedBox(
                                  width: 24,
                                  height: 24,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                    color: Colors.white,
                                  ),
                                )
                              : const Text(
                                  'Aceptar',
                                  style: TextStyle(
                                    fontSize: 18,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 16),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  String _formatETA(int seconds) {
    if (seconds < 60) return '$seconds seg';
    final minutes = (seconds / 60).round();
    return '$minutes min';
  }
}

// ---------------------------------------------------------------------------
// Countdown timer widget
// ---------------------------------------------------------------------------

class _CountdownTimer extends StatelessWidget {
  const _CountdownTimer({
    required this.countdown,
    required this.pulseAnimation,
  });

  final int countdown;
  final AnimationController pulseAnimation;

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: pulseAnimation,
      builder: (context, child) {
        final scale = 1.0 + pulseAnimation.value * 0.05;
        return Transform.scale(scale: scale, child: child);
      },
      child: SizedBox(
        width: 120,
        height: 120,
        child: Stack(
          alignment: Alignment.center,
          children: [
            CircularProgressIndicator(
              value: countdown / 20,
              strokeWidth: 8,
              color: countdown > 5 ? Colors.green : Colors.red,
              backgroundColor: Colors.white24,
            ),
            Text(
              '$countdown',
              style: const TextStyle(
                fontSize: 40,
                fontWeight: FontWeight.bold,
                color: Colors.white,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Ride info card
// ---------------------------------------------------------------------------

class _RideInfoCard extends StatelessWidget {
  const _RideInfoCard({required this.offer});

  final DispatchOffer offer;

  @override
  Widget build(BuildContext context) {
    return Card(
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            // Passenger row
            Row(
              children: [
                CircleAvatar(
                  radius: 20,
                  backgroundImage: offer.passengerPhotoUrl != null
                      ? NetworkImage(offer.passengerPhotoUrl!)
                      : null,
                  child: offer.passengerPhotoUrl == null
                      ? const Icon(Icons.person)
                      : null,
                ),
                const SizedBox(width: 12),
                Text(
                  offer.passengerName,
                  style: const TextStyle(
                    fontWeight: FontWeight.bold,
                    fontSize: 16,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),

            // Pickup
            _InfoRow(
              icon: Icons.trip_origin,
              iconColor: Colors.green,
              text: offer.pickupAddress,
            ),
            const SizedBox(height: 8),

            // Destination
            _InfoRow(
              icon: Icons.location_on,
              iconColor: Colors.red,
              text: offer.dropoffAddress,
            ),

            const Divider(height: 24),

            // Fare and distance
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceAround,
              children: [
                _Stat(
                  value: '\$${offer.estimatedFare.toStringAsFixed(2)}',
                  label: 'Tarifa estimada',
                ),
                _Stat(
                  value: '${offer.distanceKm.toStringAsFixed(1)} km',
                  label: 'Distancia',
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({
    required this.icon,
    required this.iconColor,
    required this.text,
  });

  final IconData icon;
  final Color iconColor;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Icon(icon, size: 18, color: iconColor),
        const SizedBox(width: 8),
        Expanded(
          child: Text(text, maxLines: 2, overflow: TextOverflow.ellipsis),
        ),
      ],
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.value, required this.label});

  final String value;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        Text(
          value,
          style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 18),
        ),
        Text(
          label,
          style: const TextStyle(color: Colors.grey, fontSize: 12),
        ),
      ],
    );
  }
}
