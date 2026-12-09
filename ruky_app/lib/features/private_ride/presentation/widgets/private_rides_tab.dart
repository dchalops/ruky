import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../domain/entities/dispatch_request.dart';
import '../providers/dispatch_provider.dart';
import 'active_ride_card.dart';

/// "Viajes → Carreras": private rides (taxi) under way / scheduled on top,
/// then the history (completed and cancelled). Tap → detail / tracking.
class PrivateRidesTab extends ConsumerWidget {
  const PrivateRidesTab({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final active = ref.watch(myActiveRidesProvider);
    final history = ref.watch(myRideHistoryProvider);

    Future<void> refresh() async {
      ref.invalidate(myActiveRidesProvider);
      ref.invalidate(myRideHistoryProvider);
    }

    if (active.isLoading && history.isLoading) {
      return const Center(child: CircularProgressIndicator());
    }
    final activeList = active.valueOrNull ?? const <DispatchRequest>[];
    final past = history.valueOrNull ?? const <DispatchRequest>[];

    if (activeList.isEmpty && past.isEmpty) {
      return RefreshIndicator(
        onRefresh: refresh,
        child: ListView(
          padding: const EdgeInsets.all(32),
          children: [
            const SizedBox(height: 60),
            const Icon(Icons.local_taxi_outlined,
                size: 56, color: AppColors.grey500),
            const SizedBox(height: 12),
            Text(
              history.hasError
                  ? 'No pudimos cargar tus carreras. Desliza hacia abajo para reintentar.'
                  : 'Aún no has pedido carreras privadas.',
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 16),
            Center(
              child: FilledButton.icon(
                onPressed: () => context.push('/private-ride'),
                icon: const Icon(Icons.local_taxi),
                label: const Text('Pedir una carrera'),
              ),
            ),
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: refresh,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (activeList.isNotEmpty) ...[
            const _SectionTitle('En curso y programadas'),
            for (final r in activeList) ActiveRideCard(ride: r),
            const SizedBox(height: 8),
          ],
          const _SectionTitle('Historial'),
          if (past.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 16),
              child: Text('Todavía no tienes carreras terminadas.'),
            ),
          for (final r in past) _HistoryCard(ride: r),
        ],
      ),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text);

  final String text;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: Text(
          text,
          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
        ),
      );
}

class _HistoryCard extends StatelessWidget {
  const _HistoryCard({required this.ride});

  final DispatchRequest ride;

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

  /// Quito time (UTC-5), whatever the phone's zone.
  static String _when(DateTime? utc) {
    if (utc == null) return '';
    final q = utc.toUtc().subtract(const Duration(hours: 5));
    final hh = q.hour.toString().padLeft(2, '0');
    final mm = q.minute.toString().padLeft(2, '0');
    return '${q.day} ${_months[q.month - 1]} ${q.year} · $hh:$mm';
  }

  String get _cancelText {
    final by = switch (ride.cancelledBy) {
      'CLIENT' || 'PASSENGER' => 'Cancelada por ti',
      'DRIVER' => 'Cancelada por el conductor',
      _ => 'Cancelada',
    };
    if (ride.cancelReason == 'NO_DRIVERS_AVAILABLE') {
      return 'Sin conductor disponible';
    }
    return by;
  }

  @override
  Widget build(BuildContext context) {
    final completed = ride.status == 'COMPLETED';
    final (label, color) = completed
        ? ('Completada', AppColors.success)
        : (_cancelText, AppColors.error);
    final amount = completed
        ? ride.payableFare
        : (ride.cancellationFee != null && ride.cancellationFee! > 0
            ? ride.cancellationFee
            : null);
    final when = _when(ride.scheduledAt ?? ride.createdAt);

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => context.push('/private-ride/tracking/${ride.requestId}'),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(
                    ride.scheduledAt != null ? Icons.event : Icons.local_taxi,
                    size: 18,
                    color: AppColors.grey500,
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      when.isEmpty
                          ? (ride.scheduledAt != null
                              ? 'Programada'
                              : 'Al instante')
                          : '$when${ride.scheduledAt != null ? ' · programada' : ''}',
                      style: const TextStyle(
                          fontSize: 12.5, color: AppColors.grey500),
                    ),
                  ),
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                    decoration: BoxDecoration(
                      color: color.withValues(alpha: 0.12),
                      borderRadius: BorderRadius.circular(20),
                    ),
                    child: Text(
                      label,
                      style: TextStyle(
                        color: color,
                        fontWeight: FontWeight.w700,
                        fontSize: 12,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              _Place(
                icon: Icons.trip_origin,
                color: AppColors.success,
                text: ride.originAddress ?? '',
              ),
              const SizedBox(height: 4),
              _Place(
                icon: Icons.place,
                color: AppColors.error,
                text: ride.destAddress ?? '',
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  if (ride.distanceKm != null)
                    Text(
                      '${ride.distanceKm!.toStringAsFixed(1)} km',
                      style: const TextStyle(
                          fontSize: 12.5, color: AppColors.grey500),
                    ),
                  const Spacer(),
                  if (amount != null)
                    Text(
                      '${completed ? '' : 'Cargo: '}\$${amount.toStringAsFixed(2)}',
                      style: TextStyle(
                        fontWeight: FontWeight.w800,
                        fontSize: 16,
                        color: completed ? AppColors.primary : AppColors.error,
                      ),
                    ),
                ],
              ),
            ],
          ),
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
  Widget build(BuildContext context) => Row(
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
