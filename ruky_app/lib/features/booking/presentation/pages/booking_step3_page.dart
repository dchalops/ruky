import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../data/datasources/booking_remote_datasource.dart';
import '../../domain/entities/booking_flow.dart';
import '../providers/booking_provider.dart';
import '../../../../core/utils/service_time.dart';

/// Step 3: travel date + schedule. Passes `scheduleId`, `date` and
/// `departureTime` to step 4 (required by the fare quote and the booking).
class BookingStep3Page extends ConsumerWidget {
  const BookingStep3Page({required this.args, super.key});

  final Map<String, dynamic> args;

  /// Bookable days shown as chips (today + 6).
  static const _daysAhead = 7;
  static const _weekdays = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context)!;
    final routeId = args['routeId'] as String;
    final date = ref.watch(selectedDateProvider);
    final schedulesAsync = ref.watch(
      bookingSchedulesProvider((routeId: routeId, date: date)),
    );
    final selectedSchedule = ref.watch(selectedScheduleProvider);

    final fmt = DateFormat('yyyy-MM-dd');
    final today = serviceNow();
    final days = List.generate(
      _daysAhead,
      (i) => DateTime(today.year, today.month, today.day + i),
    );

    void selectDate(String value) {
      ref.read(selectedDateProvider.notifier).state = value;
      ref.read(selectedScheduleProvider.notifier).state = null;
    }

    return Scaffold(
      appBar: AppBar(
        title: Text('${l10n.bookSeat} (2/3)'),
      ),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Padding(
            padding: EdgeInsets.fromLTRB(16, 16, 16, 8),
            child: Text('Fecha del viaje', style: AppTextStyles.titleMedium),
          ),
          SizedBox(
            height: 48,
            child: ListView.separated(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16),
              itemCount: days.length,
              separatorBuilder: (_, __) => const SizedBox(width: 8),
              itemBuilder: (context, i) {
                final value = fmt.format(days[i]);
                final label = switch (i) {
                  0 => 'Hoy',
                  1 => 'Mañana',
                  _ => '${_weekdays[days[i].weekday - 1]} ${days[i].day}',
                };
                return ChoiceChip(
                  label: Text(label),
                  selected: value == date,
                  onSelected: (_) => selectDate(value),
                );
              },
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(16),
            child: Text(l10n.selectSchedule, style: AppTextStyles.titleLarge),
          ),
          Expanded(
            child: schedulesAsync.when(
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (e, _) => Center(child: Text(bookingErrorMessage(e))),
              data: (schedules) {
                final upcoming = _upcoming(schedules, date);
                if (upcoming.isEmpty) {
                  return const Center(
                    child: Text('No hay horarios disponibles para esta fecha'),
                  );
                }
                return ListView.builder(
                  itemCount: upcoming.length,
                  itemBuilder: (context, index) {
                    final schedule = upcoming[index];
                    final isSelected = selectedSchedule == schedule.scheduleId;

                    return Card(
                      margin: const EdgeInsets.symmetric(
                        horizontal: 16,
                        vertical: 4,
                      ),
                      color: isSelected
                          ? AppColors.primary.withValues(alpha: 0.08)
                          : null,
                      child: ListTile(
                        leading: Radio<String>(
                          value: schedule.scheduleId,
                          groupValue: selectedSchedule,
                          onChanged: (v) => ref
                              .read(selectedScheduleProvider.notifier)
                              .state = v,
                        ),
                        title: Text(
                          schedule.departureTime,
                          style: AppTextStyles.titleMedium,
                        ),
                        subtitle: Text(
                          [
                            if (schedule.arrivalTime != null)
                              'Llegada ${schedule.arrivalTime}',
                            if (schedule.capacity != null)
                              '${schedule.capacity} asientos',
                          ].join(' · '),
                          style: AppTextStyles.bodySmall,
                        ),
                        onTap: () => ref
                            .read(selectedScheduleProvider.notifier)
                            .state = schedule.scheduleId,
                      ),
                    );
                  },
                );
              },
            ),
          ),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: AppButton(
                label: l10n.next,
                onPressed: selectedSchedule != null
                    ? () {
                        final schedule = schedulesAsync.valueOrNull
                            ?.where((s) => s.scheduleId == selectedSchedule)
                            .firstOrNull;
                        context.push(
                          '/booking/step4',
                          extra: {
                            'routeId': routeId,
                            'scheduleId': selectedSchedule,
                            'date': date,
                            if (schedule != null)
                              'departureTime': schedule.departureTime,
                          },
                        );
                      }
                    : null,
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// For today, keeps the schedules whose ride has not ended yet: a unit
  /// with free seats can still be booked after its departure time while it
  /// has not passed the boarding stop (the seat map tells).
  static List<BookingScheduleOption> _upcoming(
    List<BookingScheduleOption> schedules,
    String date,
  ) {
    final now = serviceNow();
    if (date != DateFormat('yyyy-MM-dd').format(now)) return schedules;
    final nowHHmm = DateFormat('HH:mm').format(now);
    return schedules.where((s) {
      final end = (s.arrivalTime != null && s.arrivalTime!.isNotEmpty)
          ? s.arrivalTime!
          : s.departureTime;
      return end.compareTo(nowHHmm) > 0;
    }).toList();
  }
}
