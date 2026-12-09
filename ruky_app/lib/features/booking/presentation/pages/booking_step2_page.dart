import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_text_styles.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../data/datasources/booking_remote_datasource.dart';
import '../providers/booking_provider.dart';

class BookingStep2Page extends ConsumerWidget {
  const BookingStep2Page({required this.args, super.key});

  final Map<String, dynamic> args;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context)!;
    final routeId = args['routeId'] as String;
    final stopsAsync = ref.watch(bookingRouteStopsProvider(routeId));
    final selectedAlightingStop = ref.watch(selectedAlightingStopProvider);
    final boardingStop = ref.watch(selectedBoardingStopProvider);

    return Scaffold(
      appBar: AppBar(
        title: Text('${l10n.bookSeat} (2/4)'),
      ),
      body: stopsAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(child: Text(bookingErrorMessage(e))),
        data: (stops) {
          // Only stops after the boarding stop
          final boardingIndex = stops.indexWhere((s) => s.id == boardingStop);
          final availableStops =
              boardingIndex >= 0 ? stops.sublist(boardingIndex + 1) : stops;

          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.all(16),
                child: Text(
                  l10n.selectAlightingStop,
                  style: AppTextStyles.titleLarge,
                ),
              ),
              Expanded(
                child: ListView.builder(
                  itemCount: availableStops.length,
                  itemBuilder: (context, index) {
                    final stop = availableStops[index];
                    final isSelected = selectedAlightingStop == stop.id;

                    return ListTile(
                      leading: Radio<String>(
                        value: stop.id,
                        groupValue: selectedAlightingStop,
                        onChanged: (v) => ref
                            .read(selectedAlightingStopProvider.notifier)
                            .state = v,
                      ),
                      title: Text(stop.name),
                      subtitle:
                          stop.address != null ? Text(stop.address!) : null,
                      selected: isSelected,
                      onTap: () => ref
                          .read(selectedAlightingStopProvider.notifier)
                          .state = stop.id,
                    );
                  },
                ),
              ),
              SafeArea(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: AppButton(
                    label: l10n.next,
                    onPressed: selectedAlightingStop != null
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
