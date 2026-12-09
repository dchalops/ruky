import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../../../shared/widgets/error_state.dart';
import '../../../../shared/widgets/map_widget.dart';
import '../providers/trip_provider.dart';
import '../../../wallet/wallet.dart';

class TripDetailPage extends ConsumerWidget {
  const TripDetailPage({required this.bookingId, super.key});

  final String bookingId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final detailAsync = ref.watch(tripDetailProvider(bookingId));
    final cancelState = ref.watch(cancelBookingProvider);

    ref.listen<CancelState>(cancelBookingProvider, (_, next) {
      if (next is CancelSuccess) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(next.message ?? 'Reserva cancelada')),
        );
        ref.invalidate(tripDetailProvider(bookingId));
        ref.read(tripListProvider.notifier).refresh();
      } else if (next is CancelError) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(next.message)),
        );
      }
    });

    return Scaffold(
      appBar: AppBar(
        title: const Text('Detalle del viaje'),
        // Opened with go() from tracking there is nothing to pop: back goes
        // to the trips list instead of leaving the passenger stuck.
        leading: BackButton(
          onPressed: () =>
              context.canPop() ? context.pop() : context.go('/trips'),
        ),
      ),
      body: detailAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorState(
          message: e.toString(),
          onRetry: () => ref.invalidate(tripDetailProvider(bookingId)),
        ),
        data: (trip) {
          return ListView(
            children: [
              // Static map with route polyline
              SizedBox(
                height: 200,
                child: MapWidget.map(
                  initialLat: -0.1807,
                  initialLng: -78.4678,
                  initialZoom: 12,
                ),
              ),

              Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // Header
                    Row(
                      children: [
                        Expanded(
                          child: Text(trip.routeName,
                              style: AppTextStyles.headlineMedium),
                        ),
                        _StatusChip(status: trip.status),
                      ],
                    ),
                    const SizedBox(height: 16),

                    // Route info
                    if (trip.boardingStopName != null) ...[
                      _InfoRow(
                        icon: Icons.trip_origin,
                        iconColor: AppColors.success,
                        label: 'Subida',
                        value: trip.boardingStopName!,
                      ),
                      const SizedBox(height: 8),
                    ],
                    if (trip.alightingStopName != null) ...[
                      _InfoRow(
                        icon: Icons.location_on,
                        iconColor: AppColors.error,
                        label: 'Bajada',
                        value: trip.alightingStopName!,
                      ),
                      const SizedBox(height: 8),
                    ],

                    // Driver & vehicle
                    if (trip.driverName != null)
                      _InfoRow(
                        icon: Icons.person,
                        label: 'Conductor',
                        value: trip.driverName!,
                      ),
                    if (trip.vehiclePlate != null) ...[
                      const SizedBox(height: 8),
                      _InfoRow(
                        icon: Icons.directions_bus,
                        label: 'Vehículo',
                        value: trip.vehiclePlate!,
                      ),
                    ],

                    // Times
                    if (trip.departureTime != null) ...[
                      const SizedBox(height: 8),
                      _InfoRow(
                        icon: Icons.access_time,
                        label: 'Salida',
                        value: trip.departureTime!,
                      ),
                    ],
                    if (trip.createdAt != null) ...[
                      const SizedBox(height: 8),
                      _InfoRow(
                        icon: Icons.calendar_today,
                        label: 'Fecha',
                        value: DateFormat('dd/MM/yyyy HH:mm')
                            .format(trip.createdAt!),
                      ),
                    ],

                    const Divider(height: 32),

                    // Fare breakdown
                    Text('Recibo', style: AppTextStyles.titleLarge),
                    const SizedBox(height: 12),
                    _FareRow(
                      label: 'Pasajeros',
                      value: '${trip.passengers}',
                    ),
                    if (trip.fareBreakdown != null) ...[
                      _FareRow(
                        label: 'Tarifa base',
                        value:
                            '\$${trip.fareBreakdown!.baseFare.toStringAsFixed(2)}',
                      ),
                      _FareRow(
                        label: 'Comisión plataforma',
                        value:
                            '\$${trip.fareBreakdown!.platformFee.toStringAsFixed(2)}',
                      ),
                      if (trip.fareBreakdown!.tip != null &&
                          trip.fareBreakdown!.tip! > 0)
                        _FareRow(
                          label: 'Propina',
                          value:
                              '\$${trip.fareBreakdown!.tip!.toStringAsFixed(2)}',
                        ),
                    ],
                    const Divider(),
                    _FareRow(
                      label: 'Total',
                      value: '\$${trip.totalAmount.toStringAsFixed(2)}',
                      isBold: true,
                    ),

                    const SizedBox(height: 24),

                    // Live map of the unit
                    if (trip.canTrack) ...[
                      AppButton(
                        label: 'Ver dónde está el conductor',
                        icon: Icons.map_outlined,
                        onPressed: () =>
                            context.push('/tracking/${trip.bookingId}'),
                      ),
                      const SizedBox(height: 12),
                    ],

                    // Invoice download
                    if (trip.paymentId != null &&
                        trip.status == 'COMPLETED') ...[
                      AppButton(
                        label: 'Descargar recibo PDF',
                        variant: AppButtonVariant.secondary,
                        icon: Icons.download,
                        onPressed: () =>
                            _downloadInvoice(context, ref, trip.paymentId!),
                      ),
                      const SizedBox(height: 12),
                    ],

                    // Rating banner
                    if (trip.status == 'COMPLETED' && !trip.hasRating) ...[
                      Card(
                        color: AppColors.primary.withValues(alpha: 0.08),
                        child: ListTile(
                          leading:
                              const Icon(Icons.star, color: AppColors.warning),
                          title: const Text('Como fue tu viaje?'),
                          subtitle: const Text('Califica tu experiencia'),
                          trailing: const Icon(Icons.chevron_right),
                          onTap: () => context.push(
                            '/rating',
                            extra: trip.bookingId,
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),
                    ],

                    // Cancel button (booking-service cancellable statuses)
                    if (trip.canCancel) ...[
                      AppButton(
                        label: 'Cancelar reserva',
                        variant: AppButtonVariant.text,
                        isLoading: cancelState is CancelLoading,
                        onPressed: () => _showCancelDialog(
                          context,
                          ref,
                          trip.bookingId,
                          departure: _departureUtc(
                            trip.departureDate,
                            trip.departureTime,
                          ),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          );
        },
      ),
    );
  }

  Future<void> _downloadInvoice(
    BuildContext context,
    WidgetRef ref,
    String paymentId,
  ) async {
    try {
      final remote = ref.read(tripRemoteDatasourceProvider);
      final url = await remote.getInvoiceUrl(paymentId);
      await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
    } on Exception catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Error: $e')),
        );
      }
    }
  }

  static const _cancelReasons = [
    'Cambio de planes',
    'El horario ya no me sirve',
    'Encontré otro medio de transporte',
    'Reservé por error',
    'Otro motivo',
  ];

  /// Departure (Quito wall clock "yyyy-MM-dd" + "HH:mm") as a UTC instant.
  static DateTime? _departureUtc(String? date, String? time) {
    if (date == null || time == null) return null;
    final local = DateTime.tryParse('${date}T$time:00Z');
    return local?.add(const Duration(hours: 5));
  }

  void _showCancelDialog(
    BuildContext context,
    WidgetRef ref,
    String id, {
    DateTime? departure,
  }) {
    var reason = _cancelReasons.first;
    final hoursLeft = departure == null
        ? null
        : departure.difference(DateTime.now().toUtc()).inMinutes / 60;
    showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setState) => AlertDialog(
          title: const Text('Cancelar reserva?'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('Esta acción no se puede deshacer.'),
                const SizedBox(height: 8),
                // Wallet rule (panel parameters) and its effect on this booking.
                Consumer(
                  builder: (ctx, ref, _) {
                    final rules =
                        ref.watch(walletSummaryProvider).valueOrNull?.rules;
                    if (rules == null) return const SizedBox.shrink();
                    final keeps = hoursLeft == null ||
                        hoursLeft >= rules.cancelCreditMinHours;
                    return Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: (keeps ? AppColors.success : AppColors.warning)
                            .withValues(alpha: 0.12),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(
                        hoursLeft == null
                            ? cancellationRuleText(rules)
                            : keeps
                                ? 'Faltan más de ${rules.cancelCreditMinHours} h para la salida: '
                                    'si ya pagaste, el valor quedará como saldo a favor por '
                                    '${rules.creditValidDays} días.'
                                : 'Faltan menos de ${rules.cancelCreditMinHours} h para la salida: '
                                    'si cancelas, el valor pagado se pierde.',
                        style: AppTextStyles.bodySmall,
                      ),
                    );
                  },
                ),
                const SizedBox(height: 12),
                const Text('Motivo', style: AppTextStyles.titleMedium),
                for (final r in _cancelReasons)
                  RadioListTile<String>(
                    dense: true,
                    contentPadding: EdgeInsets.zero,
                    value: r,
                    groupValue: reason,
                    title: Text(r),
                    onChanged: (v) => setState(() => reason = v ?? reason),
                  ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('No'),
            ),
            ElevatedButton(
              style: ElevatedButton.styleFrom(backgroundColor: AppColors.error),
              onPressed: () {
                Navigator.pop(ctx);
                ref.read(cancelBookingProvider.notifier).cancel(id, reason);
              },
              child: const Text('Sí, cancelar'),
            ),
          ],
        ),
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.status});
  final String status;

  @override
  Widget build(BuildContext context) {
    final color = switch (status) {
      'COMPLETED' => AppColors.success,
      'CONFIRMED' => AppColors.info,
      'CANCELLED' => AppColors.error,
      'IN_PROGRESS' => AppColors.warning,
      _ => AppColors.grey500,
    };
    final label = switch (status) {
      'COMPLETED' => 'Completado',
      'CONFIRMED' => 'Confirmado',
      'CANCELLED' => 'Cancelado',
      'IN_PROGRESS' => 'En curso',
      _ => status,
    };
    return Chip(
      label: Text(label,
          style: AppTextStyles.labelSmall.copyWith(color: AppColors.white)),
      backgroundColor: color,
      padding: EdgeInsets.zero,
      materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
    );
  }
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({
    required this.icon,
    required this.label,
    required this.value,
    this.iconColor,
  });
  final IconData icon;
  final String label;
  final String value;
  final Color? iconColor;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Icon(icon, size: 18, color: iconColor ?? AppColors.grey500),
        const SizedBox(width: 8),
        Text('$label: ',
            style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey500)),
        Expanded(child: Text(value, style: AppTextStyles.bodyMedium)),
      ],
    );
  }
}

class _FareRow extends StatelessWidget {
  const _FareRow(
      {required this.label, required this.value, this.isBold = false});
  final String label;
  final String value;
  final bool isBold;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(label,
              style: isBold
                  ? AppTextStyles.titleMedium
                  : AppTextStyles.bodyMedium),
          Text(value,
              style: isBold
                  ? AppTextStyles.titleMedium.copyWith(color: AppColors.primary)
                  : AppTextStyles.bodyMedium),
        ],
      ),
    );
  }
}
