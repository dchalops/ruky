import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_text_styles.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../data/datasources/booking_remote_datasource.dart';
import '../../domain/entities/booking_flow.dart';
import '../providers/booking_provider.dart';

/// Step 1/3: the passenger picks where they get on and off. The stops are the
/// route's fixed stops (configured in the panel: Rutas → paradas), shown as
/// two dropdowns; the drop-off list only has stops after the pickup.
class BookingStep1Page extends ConsumerWidget {
  const BookingStep1Page({required this.routeId, super.key});

  final String routeId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context)!;
    final stopsAsync = ref.watch(bookingRouteStopsProvider(routeId));
    final boardingId = ref.watch(selectedBoardingStopProvider);
    final alightingId = ref.watch(selectedAlightingStopProvider);

    return Scaffold(
      appBar: AppBar(title: Text('${l10n.bookSeat} (1/3)')),
      body: stopsAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(child: Text(bookingErrorMessage(e))),
        data: (stops) {
          if (stops.length < 2) {
            return const Center(child: Text('Esta ruta aún no tiene paradas'));
          }
          // The last stop can't be a pickup; drop-offs come after the pickup.
          final boardable = stops.sublist(0, stops.length - 1);
          final boardingIndex = stops.indexWhere((s) => s.id == boardingId);
          final alightable = boardingIndex >= 0
              ? stops.sublist(boardingIndex + 1)
              : <BookingStop>[];
          // Ignore a stale selection (route edited / other route).
          final pickup =
              boardable.any((s) => s.id == boardingId) ? boardingId : null;
          final dropoff =
              alightable.any((s) => s.id == alightingId) ? alightingId : null;

          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Expanded(
                child: ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    Text('¿Dónde subes y dónde bajas?',
                        style: AppTextStyles.titleLarge),
                    const SizedBox(height: 4),
                    Text(
                      'Elige tus paradas de esta ruta.',
                      style: AppTextStyles.bodySmall,
                    ),
                    const SizedBox(height: 20),
                    _StopDropdown(
                      label: l10n.selectBoardingStop,
                      icon: Icons.trip_origin,
                      stops: boardable,
                      value: pickup,
                      onChanged: (id) {
                        ref.read(selectedBoardingStopProvider.notifier).state =
                            id;
                        // A drop-off before the new pickup is no longer valid.
                        final i = stops.indexWhere((s) => s.id == id);
                        final j = stops.indexWhere((s) => s.id == alightingId);
                        if (j <= i) {
                          ref
                              .read(selectedAlightingStopProvider.notifier)
                              .state = null;
                        }
                      },
                    ),
                    const SizedBox(height: 16),
                    _StopDropdown(
                      label: l10n.selectAlightingStop,
                      icon: Icons.place,
                      stops: alightable,
                      value: dropoff,
                      hint: pickup == null ? 'Primero elige dónde subes' : null,
                      onChanged: (id) => ref
                          .read(selectedAlightingStopProvider.notifier)
                          .state = id,
                    ),
                  ],
                ),
              ),
              SafeArea(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: AppButton(
                    label: l10n.next,
                    onPressed: pickup != null && dropoff != null
                        ? () => context.push(
                              '/booking/step3',
                              extra: {'routeId': routeId},
                            )
                        : null,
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

class _StopDropdown extends StatelessWidget {
  const _StopDropdown({
    required this.label,
    required this.icon,
    required this.stops,
    required this.value,
    required this.onChanged,
    this.hint,
  });

  final String label;
  final IconData icon;
  final List<BookingStop> stops;
  final String? value;
  final ValueChanged<String?> onChanged;
  final String? hint;

  @override
  Widget build(BuildContext context) {
    return DropdownButtonFormField<String>(
      value: value,
      isExpanded: true,
      decoration: InputDecoration(
        labelText: label,
        prefixIcon: Icon(icon),
        border: const OutlineInputBorder(),
      ),
      hint: Text(hint ?? 'Elige una parada'),
      items: [
        for (final s in stops)
          DropdownMenuItem(
            value: s.id,
            child: Text(
              s.address?.isNotEmpty == true
                  ? '${s.name} · ${s.address}'
                  : s.name,
              overflow: TextOverflow.ellipsis,
            ),
          ),
      ],
      onChanged: stops.isEmpty ? null : onChanged,
    );
  }
}
