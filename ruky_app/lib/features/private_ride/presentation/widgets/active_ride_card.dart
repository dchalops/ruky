import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../../../app/theme/app_colors.dart';
import '../../domain/entities/dispatch_request.dart';

/// A private ride not finished yet (scheduled or under way); tap → tracking.
class ActiveRideCard extends StatelessWidget {
  const ActiveRideCard({required this.ride, super.key});

  final DispatchRequest ride;

  static (IconData, Color, String) statusOf(DispatchRequest r) =>
      switch (r.status) {
        'SCHEDULED' => (Icons.event, AppColors.primary, 'Programada'),
        'SEARCHING' => (Icons.search, Colors.orange, 'Buscando conductor'),
        'ASSIGNED' => (
            Icons.directions_car,
            Colors.green,
            'Conductor en camino'
          ),
        'DRIVER_ARRIVED' => (Icons.place, Colors.green, 'Tu conductor llegó'),
        'ON_TRIP' => (Icons.navigation, Colors.green, 'En viaje'),
        _ => (Icons.local_taxi, AppColors.primary, r.status),
      };

  static const _days = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
  static const _months = [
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
    'dic',
  ];

  /// "jue 20 nov, 11:45" in Quito time (UTC-5), whatever the phone's zone.
  static String quitoLabel(DateTime utc) {
    final q = utc.toUtc().subtract(const Duration(hours: 5));
    return '${_days[q.weekday - 1]} ${q.day} ${_months[q.month - 1]}, '
        '${DateFormat('HH:mm').format(q)}';
  }

  @override
  Widget build(BuildContext context) {
    final (icon, color, label) = statusOf(ride);
    final when = ride.scheduledAt;
    // scheduledAt is UTC: show it in Quito time (UTC-5).
    final whenText = when != null ? quitoLabel(when) : 'Ahora';
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: color.withValues(alpha: 0.45), width: 1.5),
      ),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => context.push('/private-ride/tracking/${ride.requestId}'),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Row(
            children: [
              CircleAvatar(
                radius: 22,
                backgroundColor: color.withValues(alpha: 0.15),
                child: Icon(icon, color: color),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            'Carrera privada · $label',
                            style: TextStyle(
                              fontWeight: FontWeight.w800,
                              color: color,
                            ),
                          ),
                        ),
                        Text(
                          whenText,
                          style: const TextStyle(
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    if ((ride.originAddress ?? '').isNotEmpty)
                      Text(
                        ride.originAddress!,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 13),
                      ),
                    if ((ride.destAddress ?? '').isNotEmpty)
                      Text(
                        '→ ${ride.destAddress!}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 13),
                      ),
                    if (ride.fare != null)
                      Text(
                        '\$${ride.fare!.toStringAsFixed(2)}',
                        style: const TextStyle(
                          fontWeight: FontWeight.w700,
                          color: AppColors.primary,
                        ),
                      ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right),
            ],
          ),
        ),
      ),
    );
  }
}

/// Compact version for Inicio: one small card per ride in a horizontal row,
/// so the routes below stay visible.
class ActiveRideChip extends StatelessWidget {
  const ActiveRideChip({required this.ride, super.key});

  final DispatchRequest ride;

  @override
  Widget build(BuildContext context) {
    final (icon, color, label) = ActiveRideCard.statusOf(ride);
    final when = ride.scheduledAt;
    final whenText = when != null ? ActiveRideCard.quitoLabel(when) : 'Ahora';
    final dest = (ride.destAddress ?? '').split(',').first;
    final fare =
        ride.fare != null ? ' · \$${ride.fare!.toStringAsFixed(2)}' : '';
    return SizedBox(
      width: 250,
      child: Card(
        margin: const EdgeInsets.only(right: 10),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: BorderSide(color: color.withValues(alpha: 0.45)),
        ),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: () => context.push('/private-ride/tracking/${ride.requestId}'),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
            child: Row(
              children: [
                CircleAvatar(
                  radius: 16,
                  backgroundColor: color.withValues(alpha: 0.15),
                  child: Icon(icon, size: 18, color: color),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '$label · $whenText',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w800,
                          color: color,
                        ),
                      ),
                      Text(
                        '→ ${dest.isEmpty ? 'Destino' : dest}$fare',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontSize: 12.5),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
