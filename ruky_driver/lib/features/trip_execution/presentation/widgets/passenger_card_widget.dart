import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../domain/entities/trip_instance.dart';

class PassengerCardWidget extends StatelessWidget {
  const PassengerCardWidget({
    super.key,
    required this.passenger,
    required this.currentStopId,
    required this.onBoard,
    required this.onNoShow,
    this.noShowWaitMinutes = 3,
    this.enabled = true,
  });

  final TripPassenger passenger;
  final String? currentStopId;
  final VoidCallback onBoard;
  final VoidCallback onNoShow;
  final int noShowWaitMinutes;
  final bool enabled;

  @override
  Widget build(BuildContext context) {
    final isAtBoardingStop = currentStopId == passenger.boardingStopId;
    // Board / no-show only after the driver registered the arrival at the stop.
    final showActions =
        enabled && passenger.isWaitingAtStop && isAtBoardingStop;
    final noShowAt = passenger.noShowAvailableAt(noShowWaitMinutes);
    final canNoShow = noShowAt == null || DateTime.now().isAfter(noShowAt);

    final (statusIcon, statusColor, statusText) = switch (passenger.status) {
      'BOARDED' => (Icons.check_circle, Colors.green, 'Abordó'),
      'NO_SHOW' => (Icons.cancel, Colors.red, 'No se presentó'),
      'ALIGHTED' => (Icons.exit_to_app, Colors.blue, 'Descendió'),
      'PENDING_PAYMENT' => (
          Icons.hourglass_empty,
          Colors.grey,
          'Pago pendiente'
        ),
      _ when passenger.isWaitingAtStop => (
          Icons.person_pin_circle,
          Colors.orange,
          'En la parada'
        ),
      _ => (Icons.person, Colors.orange, 'Esperando'),
    };

    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Stack(
                  clipBehavior: Clip.none,
                  children: [
                    CircleAvatar(
                      radius: 20,
                      backgroundColor: statusColor.withValues(alpha: 0.15),
                      foregroundImage: passenger.avatarUrl != null &&
                              passenger.avatarUrl!.isNotEmpty
                          ? CachedNetworkImageProvider(passenger.avatarUrl!)
                          : null,
                      child: Text(
                        passenger.initials,
                        style: TextStyle(
                          fontWeight: FontWeight.w800,
                          color: statusColor,
                        ),
                      ),
                    ),
                    Positioned(
                      right: -4,
                      bottom: -4,
                      child: Container(
                        decoration: const BoxDecoration(
                          color: Colors.white,
                          shape: BoxShape.circle,
                        ),
                        child: Icon(statusIcon, color: statusColor, size: 16),
                      ),
                    ),
                  ],
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        passenger.passengerName,
                        style: const TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 15,
                        ),
                      ),
                      Text(
                        '${passenger.seatsLabel} · $statusText',
                        style: TextStyle(
                          color: Colors.grey[600],
                          fontSize: 12,
                        ),
                      ),
                    ],
                  ),
                ),
                IconButton(
                  tooltip: 'Chat con ${passenger.passengerName}',
                  icon: const Icon(Icons.chat_bubble_outline, size: 20),
                  onPressed: () =>
                      context.push('/chat/booking/${passenger.bookingId}'),
                ),
              ],
            ),
            const SizedBox(height: 4),
            Row(
              children: [
                Icon(Icons.arrow_upward, size: 14, color: Colors.green[300]),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    passenger.boardingStopName,
                    style: const TextStyle(fontSize: 12),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                const SizedBox(width: 8),
                Icon(Icons.arrow_downward, size: 14, color: Colors.red[300]),
                const SizedBox(width: 4),
                Expanded(
                  child: Text(
                    passenger.alightingStopName,
                    style: const TextStyle(fontSize: 12),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ],
            ),
            if (showActions) ...[
              const SizedBox(height: 8),
              Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: canNoShow ? onNoShow : null,
                      icon: const Icon(Icons.person_off, size: 16),
                      label: Text(
                        canNoShow
                            ? 'No show'
                            : 'No show ${TimeOfDay.fromDateTime(noShowAt).format(context)}',
                      ),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: Colors.red,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: ElevatedButton.icon(
                      onPressed: onBoard,
                      icon: const Icon(Icons.how_to_reg, size: 16),
                      label: const Text('Abordar'),
                      style: ElevatedButton.styleFrom(
                        backgroundColor: Colors.green,
                        foregroundColor: Colors.white,
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}
