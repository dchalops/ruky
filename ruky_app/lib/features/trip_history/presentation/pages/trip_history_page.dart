import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/widgets/empty_state.dart';
import '../../../../shared/widgets/error_state.dart';
import '../../../private_ride/domain/entities/dispatch_request.dart';
import '../../../private_ride/presentation/providers/dispatch_provider.dart';
import '../../../private_ride/presentation/widgets/active_ride_card.dart';
import '../../../private_ride/presentation/widgets/private_rides_tab.dart';
import '../providers/trip_provider.dart';
import '../../../../core/utils/service_time.dart';
import '../../../booking/domain/entities/booking.dart';

class TripHistoryPage extends ConsumerStatefulWidget {
  const TripHistoryPage({super.key});

  @override
  ConsumerState<TripHistoryPage> createState() => _TripHistoryPageState();
}

class _TripHistoryPageState extends ConsumerState<TripHistoryPage> {
  final _scrollController = ScrollController();

  @override
  void initState() {
    super.initState();
    _scrollController.addListener(_onScroll);
  }

  @override
  void dispose() {
    _scrollController.dispose();
    super.dispose();
  }

  void _onScroll() {
    if (_scrollController.position.pixels >=
        _scrollController.position.maxScrollExtent - 200) {
      ref.read(tripListProvider.notifier).loadMore();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final state = ref.watch(tripListProvider);
    final statusFilter = ref.watch(tripStatusFilterProvider);

    final initialTab =
        GoRouterState.of(context).uri.queryParameters['tab'] == 'taxi' ? 1 : 0;
    return DefaultTabController(
      key: ValueKey('trips-tab-$initialTab'),
      initialIndex: initialTab,
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: Text(l10n.tripHistory),
          bottom: const TabBar(
            tabs: [
              Tab(icon: Icon(Icons.directions_bus), text: 'Rutas compartidas'),
              Tab(icon: Icon(Icons.local_taxi), text: 'Carreras (taxi)'),
            ],
          ),
          actions: [
            PopupMenuButton<String?>(
              icon: const Icon(Icons.filter_list),
              onSelected: (value) {
                ref.read(tripStatusFilterProvider.notifier).state = value;
              },
              itemBuilder: (_) => [
                const PopupMenuItem(value: null, child: Text('Todos')),
                const PopupMenuItem(
                    value: 'COMPLETED', child: Text('Completados')),
                const PopupMenuItem(
                    value: 'CONFIRMED', child: Text('Confirmados')),
                const PopupMenuItem(
                    value: 'CANCELLED', child: Text('Cancelados')),
              ],
            ),
            IconButton(
              icon: const Icon(Icons.date_range),
              onPressed: () => _showDateFilter(context),
            ),
          ],
        ),
        body: TabBarView(
          children: [
            _buildBody(state, l10n, statusFilter),
            const PrivateRidesTab(),
          ],
        ),
      ),
    );
  }

  Widget _buildBody(
      TripListState state, AppLocalizations l10n, String? statusFilter) {
    // Private rides (dispatch-service) not finished yet: always on top.
    const rides = <DispatchRequest>[]; // shown in the "Carreras (taxi)" tab
    final header = rides.isEmpty
        ? <Widget>[]
        : <Widget>[
            const Padding(
              padding: EdgeInsets.only(bottom: 8),
              child: Text(
                'Carreras privadas',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
              ),
            ),
            for (final r in rides) ActiveRideCard(ride: r),
            const Padding(
              padding: EdgeInsets.only(top: 4, bottom: 8),
              child: Text(
                'Rutas compartidas',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
              ),
            ),
          ];

    Future<void> refreshAll() async {
      ref.invalidate(myActiveRidesProvider);
      await ref.read(tripListProvider.notifier).refresh();
    }

    if (state.trips.isEmpty && state.isLoading && rides.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }

    if (state.error != null && state.trips.isEmpty && rides.isEmpty) {
      return ErrorState(
        message: state.error!,
        onRetry: () => ref.read(tripListProvider.notifier).refresh(),
      );
    }

    // Booked routes still ahead (can be cancelled): on top, soonest first.
    final upcoming = state.trips.where((b) => b.canCancel).toList()
      ..sort((x, y) => _departureKey(x).compareTo(_departureKey(y)));
    final upcomingIds = {for (final b in upcoming) b.id};
    final past = state.trips.where((b) => !upcomingIds.contains(b.id)).toList();
    if (upcoming.isNotEmpty) {
      header.addAll([
        const Padding(
          padding: EdgeInsets.only(bottom: 8),
          child: Text(
            'Próximos viajes',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
          ),
        ),
        for (final b in upcoming) _UpcomingTripCard(booking: b),
        if (past.isNotEmpty)
          const Padding(
            padding: EdgeInsets.only(top: 8, bottom: 8),
            child: Text(
              'Historial',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.w800),
            ),
          ),
      ]);
    }

    if (state.trips.isEmpty && rides.isEmpty) {
      return EmptyState.variant(
        EmptyVariant.emptyHistory,
        actionLabel: 'Buscar rutas',
        onAction: () => context.go('/home'),
      );
    }

    if (state.trips.isEmpty) {
      return RefreshIndicator(
        onRefresh: refreshAll,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            ...header,
            const Text('Aún no tienes reservas de rutas compartidas.'),
          ],
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: refreshAll,
      child: ListView.builder(
        controller: _scrollController,
        padding: const EdgeInsets.all(16),
        itemCount: header.length + past.length + (state.hasMore ? 1 : 0),
        itemBuilder: (context, i) {
          if (i < header.length) return header[i];
          final index = i - header.length;
          if (index >= past.length) {
            return const Center(
              child: Padding(
                padding: EdgeInsets.all(16),
                child: CircularProgressIndicator(),
              ),
            );
          }

          final booking = past[index];
          return _TripHistoryCard(
            routeName: booking.routeName ?? 'Viaje',
            origin: booking.boardingStopName ?? '',
            destination: booking.alightingStopName ?? '',
            amount: booking.totalAmount,
            status: booking.status,
            date: booking.createdAt,
            onTap: () => context.push('/trips/${booking.id}'),
          );
        },
      ),
    );
  }

  static String _departureKey(Booking b) =>
      '${b.departureDate ?? '9999-12-31'} ${b.departureTime ?? '99:99'}';

  Future<void> _showDateFilter(BuildContext context) async {
    final range = await showDateRangePicker(
      context: context,
      firstDate: DateTime(2024),
      lastDate: DateTime.now(),
    );
    if (range != null) {
      ref.read(tripDateFromProvider.notifier).state = range.start;
      ref.read(tripDateToProvider.notifier).state = range.end;
    }
  }
}

class _TripHistoryCard extends StatelessWidget {
  const _TripHistoryCard({
    required this.routeName,
    required this.origin,
    required this.destination,
    required this.amount,
    required this.status,
    this.date,
    this.onTap,
  });

  final String routeName;
  final String origin;
  final String destination;
  final double amount;
  final String status;
  final DateTime? date;
  final VoidCallback? onTap;

  Color _statusColor() {
    switch (status) {
      case 'COMPLETED':
        return AppColors.success;
      case 'CONFIRMED':
        return AppColors.info;
      case 'CANCELLED':
        return AppColors.error;
      case 'IN_PROGRESS':
        return AppColors.warning;
      default:
        return AppColors.grey500;
    }
  }

  String _statusLabel() {
    switch (status) {
      case 'COMPLETED':
        return 'Completado';
      case 'CONFIRMED':
        return 'Confirmado';
      case 'CANCELLED':
        return 'Cancelado';
      case 'IN_PROGRESS':
        return 'En curso';
      default:
        return status;
    }
  }

  @override
  Widget build(BuildContext context) {
    final dateStr =
        date != null ? DateFormat('dd/MM/yyyy HH:mm').format(date!) : '';

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(routeName, style: AppTextStyles.titleMedium),
                  ),
                  Chip(
                    label: Text(
                      _statusLabel(),
                      style: AppTextStyles.labelSmall
                          .copyWith(color: AppColors.white),
                    ),
                    backgroundColor: _statusColor(),
                    padding: EdgeInsets.zero,
                    materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                  ),
                ],
              ),
              if (origin.isNotEmpty || destination.isNotEmpty) ...[
                const SizedBox(height: 8),
                Row(
                  children: [
                    const Icon(Icons.trip_origin,
                        size: 14, color: AppColors.success),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(origin,
                          style: AppTextStyles.bodySmall,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis),
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Row(
                  children: [
                    const Icon(Icons.location_on,
                        size: 14, color: AppColors.error),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(destination,
                          style: AppTextStyles.bodySmall,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis),
                    ),
                  ],
                ),
              ],
              const SizedBox(height: 8),
              Row(
                children: [
                  Text(
                    dateStr,
                    style: AppTextStyles.bodySmall
                        .copyWith(color: AppColors.grey500),
                  ),
                  const Spacer(),
                  Text(
                    '\$${amount.toStringAsFixed(2)}',
                    style: AppTextStyles.titleMedium
                        .copyWith(color: AppColors.primary),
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

/// A booked shared route still ahead: date and time of departure, stops,
/// and "Ver o cancelar" (the detail has the cancel button and the refund rule).
class _UpcomingTripCard extends StatelessWidget {
  const _UpcomingTripCard({required this.booking});

  final Booking booking;

  String _when() {
    final date = DateTime.tryParse(booking.departureDate ?? '');
    final time = (booking.departureTime ?? '').length >= 5
        ? booking.departureTime!.substring(0, 5)
        : booking.departureTime ?? '';
    if (date == null) return time;
    final today = serviceNow();
    final d0 = DateTime(today.year, today.month, today.day);
    final diff =
        DateTime(date.year, date.month, date.day).difference(d0).inDays;
    const days = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
    const months = [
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
      'dic'
    ];
    final label = diff == 0
        ? 'Hoy'
        : diff == 1
            ? 'Mañana'
            : '${days[date.weekday - 1]} ${date.day} ${months[date.month - 1]}';
    return '$label · $time';
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final stops = [booking.boardingStopName, booking.alightingStopName]
        .whereType<String>()
        .join(' → ');
    return Card(
      margin: const EdgeInsets.only(bottom: 10),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(Icons.event_available, color: theme.colorScheme.primary),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    _when(),
                    style: const TextStyle(
                        fontSize: 16, fontWeight: FontWeight.w800),
                  ),
                ),
                Text('\$${booking.totalAmount.toStringAsFixed(2)}'),
              ],
            ),
            const SizedBox(height: 6),
            Text(booking.routeName ?? 'Ruta',
                style: const TextStyle(fontWeight: FontWeight.w600)),
            if (stops.isNotEmpty) Text(stops, style: theme.textTheme.bodySmall),
            Text(
              '${booking.passengers} ${booking.passengers == 1 ? 'asiento' : 'asientos'}'
              '${booking.vehiclePlate != null ? ' · ${booking.vehiclePlate}' : ''}',
              style: theme.textTheme.bodySmall,
            ),
            const SizedBox(height: 8),
            Align(
              alignment: Alignment.centerRight,
              child: OutlinedButton.icon(
                onPressed: () => context.push('/trips/${booking.id}'),
                icon: const Icon(Icons.open_in_new, size: 18),
                label: const Text('Ver o cancelar'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
