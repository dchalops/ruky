import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../data/datasources/booking_remote_datasource.dart';
import '../../domain/entities/booking_flow.dart';
import '../providers/booking_provider.dart';
import '../widgets/car_seat_picker.dart';
import '../widgets/transfer_payment_panel.dart';
import '../widgets/unit_card.dart';

/// Step 4: unit (vehicle + driver), seat picking on the vehicle drawing,
/// fare quote (pricing-service), payment method and confirm.
///
/// Expects `{routeId, scheduleId, date, departureTime?}` as navigation extra.
class BookingStep4Page extends ConsumerWidget {
  const BookingStep4Page({required this.args, super.key});

  final Map<String, dynamic> args;

  /// Errors that mean the quote must be requested again.
  static const _quoteErrors = {
    'FARE_EXPIRED',
    'QUOTE_NOT_FOUND',
    'QUOTE_MISMATCH'
  };

  /// Errors that mean the seat map changed (someone else took the seats).
  static const _seatErrors = {
    'SEATS_UNAVAILABLE',
    'CAPACITY_FULL',
    'INVALID_SEAT_NUMBERS',
    'SEAT_CHOICE_NEEDS_UNIT',
    'TRIP_NOT_BOOKABLE',
    'SCHEDULE_CLOSED_MIN_PASSENGERS',
  };

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context)!;
    final routeId = args['routeId'] as String;
    final scheduleId =
        (args['scheduleId'] as String?) ?? ref.watch(selectedScheduleProvider);
    final selectedDate = ref.watch(selectedDateProvider);
    final date = (args['date'] as String?) ?? selectedDate;
    final departureTime = args['departureTime'] as String?;

    final boardingStopId = ref.watch(selectedBoardingStopProvider);
    final alightingStopId = ref.watch(selectedAlightingStopProvider);
    final seatMapRequest = scheduleId != null
        ? (
            routeId: routeId,
            scheduleId: scheduleId,
            date: date,
            pickupStopId: ref.watch(selectedBoardingStopProvider),
          )
        : null;
    final seatMapAsync = seatMapRequest != null
        ? ref.watch(bookingSeatMapProvider(seatMapRequest))
        : null;
    final seatMap = seatMapAsync?.valueOrNull;
    // Units = drivers who took this schedule. Without units the passenger
    // books places in the waiting pool (no vehicle, no seat number).
    final selectedUnitId = ref.watch(selectedUnitProvider);
    final unit = seatMap == null
        ? null
        : (seatMap.unitById(selectedUnitId) ?? seatMap.units.firstOrNull);
    final waitingMode = seatMap != null &&
        !seatMap.hasUnits &&
        !seatMap.closed &&
        !seatMap.waitingClosed;
    // Only seats that are still free on the chosen unit count.
    final pickedSeats = unit == null
        ? <int>[]
        : (ref
            .watch(selectedSeatsProvider)
            .where((n) => n <= unit.capacity && unit.isFree(n))
            .toList()
          ..sort());
    final waitingSeats = ref.watch(selectedPassengersProvider);
    final seats = unit != null
        ? pickedSeats.length
        : waitingMode
            ? waitingSeats
            : 0;
    final bookingState = ref.watch(createBookingProvider);

    final routeName = ref.watch(bookingRouteNameProvider(routeId)).valueOrNull;
    final stops =
        ref.watch(bookingRouteStopsProvider(routeId)).valueOrNull ?? const [];
    String stopName(String? id) =>
        stops.where((s) => s.id == id).map((s) => s.name).firstOrNull ?? '-';

    final quoteRequest = scheduleId != null &&
            boardingStopId != null &&
            alightingStopId != null &&
            seats > 0
        ? (
            routeId: routeId,
            scheduleId: scheduleId,
            date: date,
            pickupStopId: boardingStopId,
            dropoffStopId: alightingStopId,
            seats: seats,
          )
        : null;
    final quoteAsync = quoteRequest != null
        ? ref.watch(bookingQuoteProvider(quoteRequest))
        : null;
    final quote = quoteAsync?.valueOrNull;

    final methodsAsync = ref.watch(bookingPaymentMethodsProvider);
    final methods = methodsAsync.valueOrNull ?? const <BookingPaymentMethod>[];
    final picked = ref.watch(selectedPaymentMethodProvider);
    final selectedMethodId = (methods.any((m) => m.id == picked)
            ? picked
            : null) ??
        (methods.where((m) => m.isDefault).firstOrNull ?? methods.firstOrNull)
            ?.id;
    final selectedMethod =
        methods.where((m) => m.id == selectedMethodId).firstOrNull;
    final payByTransfer = selectedMethod?.isTransfer ?? false;
    final transferProof = ref.watch(transferProofProvider);

    ref.listen<BookingState>(createBookingProvider, (_, next) {
      if (next is BookingSuccess) {
        final bookingId = next.booking.bookingId;
        resetBookingSelections(ref);
        ref.read(createBookingProvider.notifier).reset();
        context.go('/booking/confirmation', extra: bookingId);
      } else if (next is BookingError) {
        if (quoteRequest != null && _quoteErrors.contains(next.type)) {
          ref.invalidate(bookingQuoteProvider(quoteRequest));
        }
        if (seatMapRequest != null && _seatErrors.contains(next.type)) {
          ref.invalidate(bookingSeatMapProvider(seatMapRequest));
        }
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(next.message)),
        );
      }
    });

    final canConfirm = quoteRequest != null &&
        quote != null &&
        selectedMethodId != null &&
        (!payByTransfer || transferProof.isComplete) &&
        bookingState is! BookingLoading;

    return Scaffold(
      appBar: AppBar(
        title: Text('${l10n.bookSeat} (3/3)'),
      ),
      body: Column(
        children: [
          Expanded(
            child: ListView(
              padding: const EdgeInsets.all(16),
              children: [
                Text(l10n.confirmBooking, style: AppTextStyles.titleLarge),
                const SizedBox(height: 24),

                _SummaryRow(label: 'Ruta', value: routeName ?? 'Ruta'),
                const SizedBox(height: 8),
                _SummaryRow(
                  label: 'Salida',
                  value: [date, if (departureTime != null) departureTime]
                      .join(' '),
                ),
                const SizedBox(height: 8),
                _SummaryRow(label: 'Subida', value: stopName(boardingStopId)),
                const SizedBox(height: 8),
                _SummaryRow(label: 'Bajada', value: stopName(alightingStopId)),
                const Divider(height: 24),

                // Unit + seats on the vehicle drawing, or the waiting pool
                if (seatMapAsync == null)
                  const Text('Faltan datos de la reserva. Vuelve al paso 1.')
                else
                  seatMapAsync.when(
                    loading: () => const Padding(
                      padding: EdgeInsets.symmetric(vertical: 24),
                      child: Center(child: CircularProgressIndicator()),
                    ),
                    error: (e, _) => Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          bookingErrorMessage(e),
                          style: AppTextStyles.bodyMedium
                              .copyWith(color: AppColors.error),
                        ),
                        TextButton(
                          onPressed: () => ref.invalidate(
                              bookingSeatMapProvider(seatMapRequest!)),
                          child: const Text('Reintentar'),
                        ),
                      ],
                    ),
                    data: (map) {
                      if (map.closed || (!map.hasUnits && map.waitingClosed)) {
                        return _InfoBox(
                          icon: Icons.event_busy,
                          color: AppColors.error,
                          title: 'Este horario ya no está disponible',
                          text:
                              'No se completó el mínimo de ${map.minPassengers} pasajeros '
                              'o ya no hay unidades con cupo. Elige otro horario.',
                        );
                      }
                      if (!map.hasUnits) {
                        return _WaitingPool(
                          map: map,
                          seats: waitingSeats,
                          onChanged: (n) => ref
                              .read(selectedPassengersProvider.notifier)
                              .state = n,
                        );
                      }
                      final current = unit!;
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          Text(
                            map.units.length > 1
                                ? 'Elige tu unidad'
                                : 'Tu unidad',
                            style: AppTextStyles.titleMedium,
                          ),
                          const SizedBox(height: 8),
                          if (map.units.length > 1) ...[
                            SizedBox(
                              height: 92,
                              child: ListView.separated(
                                scrollDirection: Axis.horizontal,
                                itemCount: map.units.length,
                                separatorBuilder: (_, __) =>
                                    const SizedBox(width: 10),
                                itemBuilder: (_, i) {
                                  final u = map.units[i];
                                  return _UnitChoice(
                                    unit: u,
                                    selected: u.tripInstanceId ==
                                        current.tripInstanceId,
                                    onTap: () {
                                      ref
                                          .read(selectedUnitProvider.notifier)
                                          .state = u.tripInstanceId;
                                      ref
                                          .read(selectedSeatsProvider.notifier)
                                          .state = <int>{};
                                    },
                                  );
                                },
                              ),
                            ),
                            const SizedBox(height: 12),
                          ],
                          if (current.inProgress) ...[
                            const _InfoBox(
                              icon: Icons.directions_car,
                              color: AppColors.primary,
                              title: 'Este auto ya está en camino',
                              text:
                                  'Aún no pasa por tu parada de subida: reserva y te recogerá allí. '
                                  'Espera en tu parada desde ahora.',
                            ),
                            const SizedBox(height: 12),
                          ],
                          if (current.unit != null)
                            UnitCard(unit: current.unit!),
                          const SizedBox(height: 24),
                          Row(
                            children: [
                              Expanded(
                                child: Text('Elige tus asientos',
                                    style: AppTextStyles.titleMedium),
                              ),
                              Text(
                                '${current.availableSeats} libres',
                                style: AppTextStyles.bodySmall
                                    .copyWith(color: AppColors.grey700),
                              ),
                            ],
                          ),
                          const SizedBox(height: 4),
                          Text(
                            'Toca los asientos libres que quieras (máximo $maxSeatsPerBooking).',
                            style: AppTextStyles.bodySmall
                                .copyWith(color: AppColors.grey700),
                          ),
                          const SizedBox(height: 16),
                          CarSeatPicker(
                            capacity: current.capacity,
                            occupied: current.occupiedSeats,
                            selected: pickedSeats.toSet(),
                            onToggle: (n) {
                              final next = {...pickedSeats};
                              if (next.contains(n)) {
                                next.remove(n);
                              } else if (next.length >= maxSeatsPerBooking) {
                                ScaffoldMessenger.of(context)
                                  ..hideCurrentSnackBar()
                                  ..showSnackBar(
                                    const SnackBar(
                                      content: Text(
                                        'Puedes reservar hasta $maxSeatsPerBooking asientos por reserva.',
                                      ),
                                    ),
                                  );
                                return;
                              } else {
                                next.add(n);
                              }
                              ref.read(selectedUnitProvider.notifier).state =
                                  current.tripInstanceId;
                              ref.read(selectedSeatsProvider.notifier).state =
                                  next;
                            },
                          ),
                          const SizedBox(height: 12),
                          _SummaryRow(
                            label: l10n.passengers,
                            value: seats == 0
                                ? 'Ningún asiento elegido'
                                : '$seats · ${seats == 1 ? 'asiento' : 'asientos'} ${pickedSeats.join(', ')}',
                          ),
                        ],
                      );
                    },
                  ),
                const Divider(height: 24),

                // Fare quote
                if (quoteAsync == null)
                  Text(
                    seats == 0
                        ? 'Elige al menos un asiento para ver la tarifa.'
                        : 'Faltan datos de la reserva. Vuelve al paso 1.',
                  )
                else
                  quoteAsync.when(
                    loading: () => const Padding(
                      padding: EdgeInsets.symmetric(vertical: 12),
                      child: Center(child: CircularProgressIndicator()),
                    ),
                    error: (e, _) => Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'No se pudo cotizar la tarifa: ${bookingErrorMessage(e)}',
                          style: AppTextStyles.bodyMedium
                              .copyWith(color: AppColors.error),
                        ),
                        TextButton(
                          onPressed: () => ref
                              .invalidate(bookingQuoteProvider(quoteRequest!)),
                          child: const Text('Reintentar'),
                        ),
                      ],
                    ),
                    data: (q) => Column(
                      children: [
                        _SummaryRow(
                          label: l10n.pricePerSeat,
                          value: '\$${q.farePerSeat.toStringAsFixed(2)}',
                        ),
                        const SizedBox(height: 8),
                        _SummaryRow(
                          label: l10n.total,
                          value: '\$${q.totalFare.toStringAsFixed(2)}',
                          bold: true,
                        ),
                      ],
                    ),
                  ),
                const Divider(height: 24),

                // Payment method (payment-service)
                Text(l10n.paymentMethod, style: AppTextStyles.titleMedium),
                const SizedBox(height: 4),
                Text(
                  'Las rutas se pagan al reservar: tu puesto queda asegurado '
                  'con transferencia, tarjeta o saldo a favor. El efectivo es '
                  'solo para carreras privadas.',
                  style: AppTextStyles.bodySmall
                      .copyWith(color: AppColors.grey700),
                ),
                const SizedBox(height: 8),
                methodsAsync.when(
                  loading: () =>
                      const Center(child: CircularProgressIndicator()),
                  error: (e, _) => Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(bookingErrorMessage(e)),
                      TextButton(
                        onPressed: () =>
                            ref.invalidate(bookingPaymentMethodsProvider),
                        child: const Text('Reintentar'),
                      ),
                    ],
                  ),
                  data: (list) {
                    if (list.isEmpty) {
                      return Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'No tienes métodos de pago registrados.',
                          ),
                          TextButton.icon(
                            onPressed: () async {
                              await context.push('/payment-methods');
                              ref.invalidate(bookingPaymentMethodsProvider);
                            },
                            icon: const Icon(Icons.add_card),
                            label: const Text('Agregar método de pago'),
                          ),
                        ],
                      );
                    }
                    return Column(
                      children: [
                        for (final m in list)
                          RadioListTile<String>(
                            value: m.id,
                            groupValue: selectedMethodId,
                            onChanged: m.isWallet &&
                                    quote != null &&
                                    (m.balance ?? 0) + 0.001 < quote.totalFare
                                ? null
                                : (v) => ref
                                    .read(
                                        selectedPaymentMethodProvider.notifier)
                                    .state = v,
                            title: Text(m.label),
                            subtitle: m.isTransfer
                                ? const Text('Sube el comprobante o el número')
                                : m.isCash
                                    ? const Text('Pagas al conductor al subir')
                                    : m.isWallet
                                        ? Text(
                                            quote != null &&
                                                    (m.balance ?? 0) + 0.001 <
                                                        quote.totalFare
                                                ? 'Disponible \$${(m.balance ?? 0).toStringAsFixed(2)} · no alcanza para esta reserva'
                                                : 'Disponible \$${(m.balance ?? 0).toStringAsFixed(2)}',
                                          )
                                        : null,
                            secondary: Icon(
                              m.isCash
                                  ? Icons.money
                                  : m.isTransfer
                                      ? Icons.account_balance
                                      : m.isWallet
                                          ? Icons.account_balance_wallet
                                          : Icons.credit_card,
                            ),
                          ),
                        if (payByTransfer)
                          TransferPaymentPanel(
                            instructions: selectedMethod?.instructions,
                          ),
                      ],
                    );
                  },
                ),
              ],
            ),
          ),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: AppButton(
                label: l10n.confirmBooking,
                isLoading: bookingState is BookingLoading,
                onPressed: canConfirm
                    ? () {
                        // Promoted non-null by canConfirm.
                        final req = quoteRequest;
                        final q = quote;
                        final methodId = selectedMethodId;
                        if (q.isExpired) {
                          ref.invalidate(bookingQuoteProvider(req));
                          return;
                        }
                        ref.read(createBookingProvider.notifier).create(
                              CreateBookingParams(
                                routeId: routeId,
                                scheduleId: req.scheduleId,
                                date: req.date,
                                seats: req.seats,
                                seatNumbers:
                                    unit != null ? pickedSeats : const [],
                                tripInstanceId: unit?.tripInstanceId,
                                pickupStopId: req.pickupStopId,
                                dropoffStopId: req.dropoffStopId,
                                fareQuoteId: q.id,
                                paymentMethodId: methodId,
                                transferReference: payByTransfer
                                    ? transferProof.reference.trim()
                                    : null,
                                transferReceiptId: payByTransfer
                                    ? transferProof.receiptId
                                    : null,
                              ),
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
}

class _SummaryRow extends StatelessWidget {
  const _SummaryRow({
    required this.label,
    required this.value,
    this.bold = false,
  });

  final String label;
  final String value;
  final bool bold;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(
          label,
          style: bold ? AppTextStyles.titleMedium : AppTextStyles.bodyLarge,
        ),
        const SizedBox(width: 16),
        Flexible(
          child: Text(
            value,
            textAlign: TextAlign.end,
            style: bold
                ? AppTextStyles.titleMedium.copyWith(color: AppColors.primary)
                : AppTextStyles.bodyLarge,
          ),
        ),
      ],
    );
  }
}

class _InfoBox extends StatelessWidget {
  const _InfoBox({
    required this.icon,
    required this.color,
    required this.title,
    required this.text,
  });

  final IconData icon;
  final Color color;
  final String title;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.08),
        border: Border.all(color: color.withValues(alpha: 0.35)),
        borderRadius: BorderRadius.circular(16),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: color),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title,
                    style: AppTextStyles.titleMedium.copyWith(color: color)),
                const SizedBox(height: 4),
                Text(text, style: AppTextStyles.bodyMedium),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// No unit yet: book places in the schedule's waiting pool.
class _WaitingPool extends StatelessWidget {
  const _WaitingPool({
    required this.map,
    required this.seats,
    required this.onChanged,
  });

  final SeatMap map;
  final int seats;
  final ValueChanged<int> onChanged;

  @override
  Widget build(BuildContext context) {
    final deadline =
        map.applicationDeadline?.toUtc().subtract(const Duration(hours: 5));
    final deadlineText = deadline == null
        ? 'la hora de salida'
        : 'las ${deadline.hour.toString().padLeft(2, '0')}:${deadline.minute.toString().padLeft(2, '0')}, la hora de salida';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            gradient: LinearGradient(
              colors: [
                AppColors.accent.withValues(alpha: 0.18),
                AppColors.primary.withValues(alpha: 0.10),
              ],
            ),
            borderRadius: BorderRadius.circular(18),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  const Icon(Icons.hourglass_top_rounded,
                      color: AppColors.primary),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Aún no hay unidad para este horario',
                      style: AppTextStyles.titleMedium,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                'Reserva tu puesto ahora. Cuando un conductor tome la ruta '
                '(puede hacerlo hasta $deadlineText) te asignaremos unidad y asiento y te avisaremos. '
                'Si 15 minutos antes aún no hay conductor te lo diremos, y si nadie la toma, '
                'la reserva se cancela sin costo. El mínimo es de ${map.minPassengers} pasajeros: '
                'si no se completa, el conductor decide si realiza el viaje.',
                style: AppTextStyles.bodyMedium,
              ),
              if (map.waitingPassengers > 0) ...[
                const SizedBox(height: 10),
                Row(
                  children: [
                    const Icon(Icons.people_alt,
                        size: 18, color: AppColors.primary),
                    const SizedBox(width: 6),
                    Text(
                      map.waitingPassengers == 1
                          ? '1 pasajero ya espera en este horario'
                          : '${map.waitingPassengers} pasajeros ya esperan en este horario',
                      style: AppTextStyles.bodySmall
                          .copyWith(fontWeight: FontWeight.w700),
                    ),
                  ],
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 16),
        Row(
          children: [
            Expanded(
                child:
                    Text('Puestos a reservar', style: AppTextStyles.bodyLarge)),
            IconButton(
              onPressed: seats > 1 ? () => onChanged(seats - 1) : null,
              icon: const Icon(Icons.remove_circle_outline),
            ),
            Text('$seats', style: AppTextStyles.titleMedium),
            IconButton(
              onPressed: seats < maxSeatsPerBooking
                  ? () => onChanged(seats + 1)
                  : null,
              icon: const Icon(Icons.add_circle_outline),
            ),
          ],
        ),
      ],
    );
  }
}

/// Compact selectable unit (when several drivers took the schedule).
class _UnitChoice extends StatelessWidget {
  const _UnitChoice({
    required this.unit,
    required this.selected,
    required this.onTap,
  });

  final UnitSeatMap unit;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final v = unit.unit?.vehicle;
    final d = unit.unit?.driver;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: Container(
        width: 170,
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: selected
              ? AppColors.primary.withValues(alpha: 0.10)
              : AppColors.white,
          border: Border.all(
            color: selected ? AppColors.primary : AppColors.grey300,
            width: selected ? 2 : 1,
          ),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text(
              v?.plate ?? 'Unidad',
              style: AppTextStyles.titleMedium
                  .copyWith(fontWeight: FontWeight.w800),
            ),
            Text(
              [v?.title, d?.displayName].whereType<String>().join(' · '),
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: AppTextStyles.bodySmall,
            ),
            const SizedBox(height: 4),
            Text(
              '${unit.availableSeats} libres de ${unit.capacity}',
              style: AppTextStyles.bodySmall.copyWith(
                  color: AppColors.primary, fontWeight: FontWeight.w700),
            ),
          ],
        ),
      ),
    );
  }
}
