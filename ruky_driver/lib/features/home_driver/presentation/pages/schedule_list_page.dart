import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../providers/home_driver_provider.dart';

class ScheduleListPage extends ConsumerStatefulWidget {
  const ScheduleListPage({super.key});

  @override
  ConsumerState<ScheduleListPage> createState() => _ScheduleListPageState();
}

class _ScheduleListPageState extends ConsumerState<ScheduleListPage>
    with SingleTickerProviderStateMixin {
  late TabController _tabController;

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 3, vsync: this);
  }

  @override
  void dispose() {
    _tabController.dispose();
    super.dispose();
  }

  ({String from, String to}) _dateRange(int tabIndex) {
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final fmt = DateFormat('yyyy-MM-dd');

    return switch (tabIndex) {
      0 => (from: fmt.format(today), to: fmt.format(today)),
      1 => (
          from: fmt.format(today.add(const Duration(days: 1))),
          to: fmt.format(today.add(const Duration(days: 1))),
        ),
      _ => (
          from: fmt.format(today),
          to: fmt.format(today.add(const Duration(days: 7))),
        ),
    };
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Horarios'),
        bottom: TabBar(
          controller: _tabController,
          tabs: const [
            Tab(text: 'Hoy'),
            Tab(text: 'Mañana'),
            Tab(text: 'Semana'),
          ],
        ),
      ),
      body: TabBarView(
        controller: _tabController,
        children: [
          _ScheduleTab(dateRange: _dateRange(0)),
          _ScheduleTab(dateRange: _dateRange(1)),
          _ScheduleTab(dateRange: _dateRange(2)),
        ],
      ),
    );
  }
}

class _ScheduleTab extends ConsumerWidget {
  const _ScheduleTab({required this.dateRange});

  final ({String from, String to}) dateRange;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final scheduleAsync = ref.watch(
      scheduleProvider((from: dateRange.from, to: dateRange.to)),
    );

    return scheduleAsync.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (e, _) => Center(child: Text('Error: $e')),
      data: (trips) {
        if (trips.isEmpty) {
          return const Center(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.event_busy, size: 48, color: Colors.grey),
                SizedBox(height: 16),
                Text('Sin viajes programados'),
              ],
            ),
          );
        }

        return ListView.builder(
          padding: const EdgeInsets.all(16),
          itemCount: trips.length,
          itemBuilder: (context, index) {
            final trip = trips[index];

            final statusColor = switch (trip.status) {
              'IN_PROGRESS' => Colors.green,
              'LOCKED' => Colors.orange,
              'COMPLETED' || 'CANCELLED' => Colors.grey,
              _ => Colors.blue,
            };
            final statusText = switch (trip.status) {
              'IN_PROGRESS' => 'EN CURSO',
              'LOCKED' => 'POR INICIAR',
              'COMPLETED' => 'COMPLETADO',
              'CANCELLED' => 'CANCELADO',
              _ => 'PROGRAMADO',
            };

            return Card(
              margin: const EdgeInsets.only(bottom: 12),
              child: InkWell(
                onTap: trip.isOperable
                    ? () => context.push('/trip/${trip.tripInstanceId}')
                    : null,
                borderRadius: BorderRadius.circular(12),
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Row(
                    children: [
                      Column(
                        children: [
                          Text(
                            trip.departureTime,
                            style: Theme.of(context)
                                .textTheme
                                .titleMedium
                                ?.copyWith(fontWeight: FontWeight.bold),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 8,
                              vertical: 2,
                            ),
                            decoration: BoxDecoration(
                              color: statusColor.withValues(alpha: 0.1),
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: Text(
                              statusText,
                              style: TextStyle(
                                color: statusColor,
                                fontSize: 10,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(width: 16),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              trip.routeName,
                              style: Theme.of(context).textTheme.titleSmall,
                            ),
                            if (trip.departureDate != null)
                              Text(
                                trip.departureDate!,
                                style: TextStyle(
                                  color: Colors.grey[500],
                                  fontSize: 12,
                                ),
                              ),
                            const SizedBox(height: 4),
                            Text(
                              '${trip.passengerCount}/${trip.totalSeats} pasajeros',
                              style: TextStyle(
                                color: Colors.grey[600],
                                fontSize: 13,
                              ),
                            ),
                            if (trip.vehiclePlate != null)
                              Text(
                                trip.vehiclePlate!,
                                style: TextStyle(
                                  color: Colors.grey[500],
                                  fontSize: 12,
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
          },
        );
      },
    );
  }
}
