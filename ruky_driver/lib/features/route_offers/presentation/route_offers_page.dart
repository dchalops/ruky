import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../../app/theme/app_colors.dart';
import '../../../shared/widgets/access_blocked_card.dart';
import '../../auth_driver/presentation/providers/auth_driver_provider.dart';
import '../data/route_offers_repository.dart';
import '../domain/route_offer.dart';
import 'route_offers_providers.dart';
import 'schedule_change.dart';

/// "Rutas disponibles": the driver takes (postula a) shared-route schedules.
///
/// Passengers only see the units of the drivers who took a schedule. A
/// schedule can be taken until 3 h before departure; then, if the unit did not
/// reach the route's minimum passengers, the trip is cancelled.
class RouteOffersPage extends ConsumerWidget {
  const RouteOffersPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final date = ref.watch(routeOffersDateProvider);
    final onlyWaiting = ref.watch(routeOffersOnlyWaitingProvider);
    final offersAsync = ref.watch(routeOffersProvider(date));

    return Scaffold(
      backgroundColor: AppColors.background,
      body: RefreshIndicator(
        onRefresh: () async => ref.invalidate(routeOffersProvider(date)),
        child: CustomScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: [
            const SliverToBoxAdapter(child: _Header()),
            if (ref.watch(currentDriverProvider).valueOrNull case final me?
                when !me.accessEnabled)
              SliverToBoxAdapter(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
                  child: AccessBlockedCard(driver: me, compact: true),
                ),
              ),
            SliverToBoxAdapter(child: _DateChips(selected: date)),
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
                child: Row(
                  children: [
                    FilterChip(
                      label: const Text('Con pasajeros esperando'),
                      avatar: const Icon(Icons.people_alt_outlined, size: 18),
                      selected: onlyWaiting,
                      onSelected: (v) => ref
                          .read(routeOffersOnlyWaitingProvider.notifier)
                          .state = v,
                    ),
                  ],
                ),
              ),
            ),
            ...offersAsync.when(
              loading: () => [
                const SliverFillRemaining(
                  hasScrollBody: false,
                  child: Center(child: CircularProgressIndicator()),
                ),
              ],
              error: (e, _) => [
                SliverFillRemaining(
                  hasScrollBody: false,
                  child: _Message(
                    icon: Icons.cloud_off_outlined,
                    title: 'No se pudieron cargar las rutas',
                    text: routeOffersErrorMessage(e),
                    action: TextButton(
                      onPressed: () =>
                          ref.invalidate(routeOffersProvider(date)),
                      child: const Text('Reintentar'),
                    ),
                  ),
                ),
              ],
              data: (all) {
                final offers = onlyWaiting
                    ? all
                        .where((o) => o.waitingPassengers > 0 || o.taken)
                        .toList()
                    : all;
                if (offers.isEmpty) {
                  return [
                    SliverFillRemaining(
                      hasScrollBody: false,
                      child: _Message(
                        icon: Icons.event_busy_outlined,
                        title: onlyWaiting
                            ? 'No hay pasajeros esperando'
                            : 'No quedan horarios este día',
                        text: onlyWaiting
                            ? 'Ningún horario de este día tiene pasajeros esperando unidad. Prueba otro día.'
                            : 'Elige otro día para ver los horarios disponibles.',
                      ),
                    ),
                  ];
                }
                return [
                  SliverPadding(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                    sliver: SliverList.separated(
                      itemCount: offers.length,
                      separatorBuilder: (_, __) => const SizedBox(height: 12),
                      itemBuilder: (_, i) => _OfferCard(offer: offers[i]),
                    ),
                  ),
                ];
              },
            ),
          ],
        ),
      ),
    );
  }
}

class _Header extends StatelessWidget {
  const _Header();

  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.of(context).padding.top;
    return Container(
      padding: EdgeInsets.fromLTRB(20, top + 20, 20, 22),
      decoration: const BoxDecoration(
        gradient: AppColors.heroGradient,
        borderRadius: BorderRadius.vertical(bottom: Radius.circular(28)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Rutas disponibles',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: 26,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
              IconButton(
                tooltip: 'Mis cambios de horario',
                onPressed: () => context.push('/schedule-changes'),
                icon: const Icon(Icons.edit_calendar, color: Colors.white),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            'Toma los horarios que quieras trabajar. Los pasajeros solo ven tu unidad en los horarios que tomes.',
            style: TextStyle(
                color: Colors.white.withValues(alpha: 0.9), height: 1.35),
          ),
          const SizedBox(height: 14),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.16),
              borderRadius: BorderRadius.circular(14),
            ),
            child: const Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.schedule, color: Colors.white, size: 18),
                SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Puedes tomar un horario hasta su hora de salida y te llevas a los pasajeros que esperan. Si 3 horas antes no llegas al mínimo, te preguntaremos si igual la realizas.',
                    style: TextStyle(
                        color: Colors.white, fontSize: 13, height: 1.3),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _DateChips extends ConsumerWidget {
  const _DateChips({required this.selected});

  final String selected;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final today = serviceNow();
    final fmt = DateFormat('yyyy-MM-dd');
    final days = List.generate(
      7,
      (i) => DateTime(today.year, today.month, today.day + i),
    );
    String label(int i, DateTime d) {
      if (i == 0) return 'Hoy';
      if (i == 1) return 'Mañana';
      const names = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
      return '${names[d.weekday - 1]} ${d.day}';
    }

    return SizedBox(
      height: 64,
      child: ListView.separated(
        padding: const EdgeInsets.fromLTRB(16, 14, 16, 6),
        scrollDirection: Axis.horizontal,
        itemCount: days.length,
        separatorBuilder: (_, __) => const SizedBox(width: 8),
        itemBuilder: (_, i) {
          final value = fmt.format(days[i]);
          return ChoiceChip(
            label: Text(label(i, days[i])),
            selected: value == selected,
            onSelected: (_) =>
                ref.read(routeOffersDateProvider.notifier).state = value,
          );
        },
      ),
    );
  }
}

class _OfferCard extends ConsumerStatefulWidget {
  const _OfferCard({required this.offer});

  final RouteOffer offer;

  @override
  ConsumerState<_OfferCard> createState() => _OfferCardState();
}

class _OfferCardState extends ConsumerState<_OfferCard> {
  bool _busy = false;

  RouteOffer get o => widget.offer;

  Future<void> _take() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('¿Tomar esta ruta?'),
        content: Text(
          '${o.shortName ?? o.routeName} · ${o.departureTime}\n\n'
          '${o.waitingPassengers > 0 ? 'Te asignaremos los ${o.waitingPassengers} pasajero(s) que esperan unidad. ' : ''}'
          '${o.lateTake ? 'Faltan menos de 3 horas: la tomas bajo tu responsabilidad y la ruta queda confirmada aunque no llegue al mínimo de ${o.minPassengers} pasajeros.' : 'El mínimo es ${o.minPassengers} pasajeros. Si 3 horas antes no se completa, te preguntaremos si igual la realizas.'}',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancelar'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Tomar ruta'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      final outcome = await ref.read(routeOffersRepositoryProvider).apply(o);
      messenger.showSnackBar(SnackBar(
        content: Text(
          outcome.alreadyApplied
              ? 'Ya habías tomado este horario.'
              : outcome.assignedFromWaiting > 0
                  ? '¡Ruta tomada! Se te asignaron ${outcome.assignedFromWaiting} pasajero(s).'
                  : '¡Ruta tomada! Los pasajeros ya pueden reservar en tu unidad.',
        ),
      ));
    } on Exception catch (e) {
      messenger
          .showSnackBar(SnackBar(content: Text(routeOffersErrorMessage(e))));
    } finally {
      if (mounted) setState(() => _busy = false);
      ref.invalidate(routeOffersProvider(o.date));
    }
  }

  Future<void> _decide(bool accept) async {
    final trip = o.myTrip;
    if (trip == null) return;
    if (!accept) {
      final sure = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('¿Cancelar la ruta?'),
          content: const Text(
            'Los pasajeros reservados recibirán un aviso y el reembolso completo.',
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: const Text('Volver')),
            FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('Sí, cancelar')),
          ],
        ),
      );
      if (sure != true || !mounted) return;
    }
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref
          .read(routeOffersRepositoryProvider)
          .decide(trip.tripInstanceId, accept: accept);
      messenger.showSnackBar(SnackBar(
        content: Text(
          accept
              ? 'Ruta confirmada. Avisamos a tus pasajeros.'
              : 'Ruta cancelada. Avisamos a tus pasajeros.',
        ),
      ));
    } on Exception catch (e) {
      messenger
          .showSnackBar(SnackBar(content: Text(routeOffersErrorMessage(e))));
    } finally {
      if (mounted) setState(() => _busy = false);
      ref.invalidate(routeOffersProvider(o.date));
    }
  }

  Future<void> _requestChange() async {
    final trip = o.myTrip;
    if (trip == null) return;
    final sent = await showScheduleChangeSheet(context, o, trip);
    if (!sent || !mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(
      content: Text(
          'Solicitud enviada. Te avisaremos cuando la administración la revise.'),
    ));
  }

  Future<void> _withdraw() async {
    final trip = o.myTrip;
    if (trip == null) return;
    setState(() => _busy = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref
          .read(routeOffersRepositoryProvider)
          .withdraw(trip.tripInstanceId);
      messenger.showSnackBar(
        const SnackBar(content: Text('Te retiraste de este horario.')),
      );
    } on Exception catch (e) {
      messenger
          .showSnackBar(SnackBar(content: Text(routeOffersErrorMessage(e))));
    } finally {
      if (mounted) setState(() => _busy = false);
      ref.invalidate(routeOffersProvider(o.date));
    }
  }

  @override
  Widget build(BuildContext context) {
    final trip = o.myTrip;
    final waiting = o.waitingPassengers > 0;
    final stripe = trip != null
        ? AppColors.primaryGradient
        : waiting
            ? AppColors.warmGradient
            : AppColors.tealGradient;

    return Container(
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(20),
        boxShadow: [
          BoxShadow(
            color: AppColors.primary.withValues(alpha: 0.08),
            blurRadius: 16,
            offset: const Offset(0, 6),
          ),
        ],
      ),
      clipBehavior: Clip.antiAlias,
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Container(width: 6, decoration: BoxDecoration(gradient: stripe)),
            Expanded(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Text(
                          o.departureTime,
                          style: const TextStyle(
                            fontSize: 26,
                            fontWeight: FontWeight.w800,
                            color: AppColors.textStrong,
                          ),
                        ),
                        if (o.arrivalTime.isNotEmpty)
                          Padding(
                            padding: const EdgeInsets.only(left: 8, top: 6),
                            child: Text(
                              '→ ${o.arrivalTime}',
                              style:
                                  const TextStyle(color: AppColors.textMuted),
                            ),
                          ),
                        const Spacer(),
                        if (o.shortName != null)
                          Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 10, vertical: 4),
                            decoration: BoxDecoration(
                              gradient: AppColors.primaryGradient,
                              borderRadius: BorderRadius.circular(10),
                            ),
                            child: Text(
                              o.shortName!,
                              style: const TextStyle(
                                color: Colors.white,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      o.routeName,
                      style: const TextStyle(
                          fontWeight: FontWeight.w700, fontSize: 15),
                    ),
                    const SizedBox(height: 10),
                    Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      children: [
                        _Pill(
                          icon: Icons.people_alt,
                          text: waiting
                              ? '${o.waitingPassengers} esperando unidad'
                              : 'Nadie esperando',
                          color: waiting
                              ? AppColors.accentDark
                              : AppColors.textMuted,
                          background: waiting
                              ? AppColors.accentContainer
                              : AppColors.surfaceVariant,
                        ),
                        _Pill(
                          icon: Icons.flag_outlined,
                          text: 'Mínimo ${o.minPassengers}',
                          color: AppColors.secondary,
                          background: AppColors.secondaryContainer,
                        ),
                        _Pill(
                          icon: Icons.directions_car_filled_outlined,
                          text:
                              o.units == 1 ? '1 unidad' : '${o.units} unidades',
                          color: AppColors.sky,
                          background: AppColors.skyContainer,
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    if (trip != null && trip.decisionPending)
                      _DecisionBox(
                        trip: trip,
                        minPassengers: o.minPassengers,
                        busy: _busy,
                        onDecide: _decide,
                      )
                    else if (trip != null) ...[
                      _TakenRow(
                        trip: trip,
                        minPassengers: o.minPassengers,
                        busy: _busy,
                        onWithdraw: trip.passengers == 0 && o.applicationOpen
                            ? _withdraw
                            : null,
                      ),
                      if (const {'SCHEDULED', 'OPEN', 'LOCKED'}
                          .contains(trip.status))
                        Align(
                          alignment: Alignment.centerRight,
                          child: TextButton.icon(
                            onPressed: _busy ? null : _requestChange,
                            icon: const Icon(Icons.edit_calendar, size: 18),
                            label: const Text('Solicitar cambio de horario'),
                          ),
                        ),
                    ]
                    else if (o.applicationOpen)
                      SizedBox(
                        width: double.infinity,
                        child: FilledButton.icon(
                          onPressed: _busy ? null : _take,
                          icon: _busy
                              ? const SizedBox(
                                  width: 18,
                                  height: 18,
                                  child: CircularProgressIndicator(
                                      strokeWidth: 2, color: Colors.white),
                                )
                              : const Icon(Icons.add_road),
                          label: Text(waiting
                              ? 'Tomar ruta y llevar pasajeros'
                              : 'Tomar ruta'),
                          style: FilledButton.styleFrom(
                            minimumSize: const Size(0, 46),
                            backgroundColor: waiting
                                ? AppColors.accentDark
                                : AppColors.primaryMid,
                          ),
                        ),
                      )
                    else
                      const Row(
                        children: [
                          Icon(Icons.lock_clock,
                              size: 18, color: AppColors.textMuted),
                          SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              'Cerrado: este horario ya salió.',
                              style: TextStyle(color: AppColors.textMuted),
                            ),
                          ),
                        ],
                      ),
                    if (trip == null && o.applicationOpen && o.lateTake)
                      const Padding(
                        padding: EdgeInsets.only(top: 8),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Icon(Icons.info_outline,
                                size: 16, color: AppColors.accentDark),
                            SizedBox(width: 6),
                            Expanded(
                              child: Text(
                                'Toma tardía: bajo tu responsabilidad, no se cancela por el mínimo de pasajeros.',
                                style: TextStyle(
                                    fontSize: 12,
                                    color: AppColors.accentDark,
                                    fontWeight: FontWeight.w600),
                              ),
                            ),
                          ],
                        ),
                      ),
                    if (trip == null &&
                        o.applicationOpen &&
                        o.applicationDeadline != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 6),
                        child: Text(
                          'Puedes tomarla hasta las ${DateFormat('HH:mm').format(o.deadlineInQuito!)}',
                          style: const TextStyle(
                              fontSize: 12, color: AppColors.textMuted),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _TakenRow extends StatelessWidget {
  const _TakenRow({
    required this.trip,
    required this.minPassengers,
    required this.busy,
    this.onWithdraw,
  });

  final MyOfferTrip trip;
  final int minPassengers;
  final bool busy;
  final VoidCallback? onWithdraw;

  @override
  Widget build(BuildContext context) {
    final reached = trip.passengers >= minPassengers;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.primaryContainer,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        children: [
          const Icon(Icons.check_circle, color: AppColors.primaryMid),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  trip.confirmed
                      ? 'Tomaste este horario · confirmado'
                      : 'Tomaste este horario',
                  style: const TextStyle(
                      fontWeight: FontWeight.w800, color: AppColors.primary),
                ),
                Text(
                  '${trip.passengers}/${trip.capacity} pasajeros · '
                  '${reached ? 'mínimo alcanzado' : 'faltan ${minPassengers - trip.passengers} para el mínimo'}',
                  style: const TextStyle(
                      fontSize: 13, color: AppColors.textStrong),
                ),
              ],
            ),
          ),
          if (onWithdraw != null)
            TextButton(
              onPressed: busy ? null : onWithdraw,
              style: TextButton.styleFrom(minimumSize: const Size(0, 40)),
              child: const Text('Retirarme'),
            ),
        ],
      ),
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill({
    required this.icon,
    required this.text,
    required this.color,
    required this.background,
  });

  final IconData icon;
  final String text;
  final Color color;
  final Color background;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 15, color: color),
          const SizedBox(width: 5),
          Text(
            text,
            style: TextStyle(
                color: color, fontWeight: FontWeight.w700, fontSize: 12.5),
          ),
        ],
      ),
    );
  }
}

class _Message extends StatelessWidget {
  const _Message({
    required this.icon,
    required this.title,
    required this.text,
    this.action,
  });

  final IconData icon;
  final String title;
  final String text;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(32),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Container(
            padding: const EdgeInsets.all(18),
            decoration: const BoxDecoration(
              shape: BoxShape.circle,
              color: AppColors.primaryContainer,
            ),
            child: Icon(icon, size: 40, color: AppColors.primaryMid),
          ),
          const SizedBox(height: 16),
          Text(
            title,
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 6),
          Text(
            text,
            textAlign: TextAlign.center,
            style: const TextStyle(color: AppColors.textMuted),
          ),
          if (action != null) ...[const SizedBox(height: 12), action!],
        ],
      ),
    );
  }
}

/// Trip below the minimum: the driver decides whether they run it.
class _DecisionBox extends StatelessWidget {
  const _DecisionBox({
    required this.trip,
    required this.minPassengers,
    required this.busy,
    required this.onDecide,
  });

  final MyOfferTrip trip;
  final int minPassengers;
  final bool busy;
  final ValueChanged<bool> onDecide;

  @override
  Widget build(BuildContext context) {
    final deadline = trip.decisionDeadlineInQuito;
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: AppColors.accentContainer,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.accentDark.withValues(alpha: 0.4)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Tienes ${trip.passengers} pasajero(s) y el mínimo es $minPassengers. ¿Realizas la ruta?',
            style: const TextStyle(
                fontWeight: FontWeight.w800, color: AppColors.onAccent),
          ),
          const SizedBox(height: 4),
          Text(
            'Si la realizas, va bajo tu responsabilidad.'
            '${deadline != null ? ' Responde antes de las ${DateFormat('HH:mm').format(deadline)}; si no, se cancela.' : ''}',
            style: const TextStyle(fontSize: 12.5, color: AppColors.textStrong),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: busy ? null : () => onDecide(false),
                  style:
                      OutlinedButton.styleFrom(minimumSize: const Size(0, 44)),
                  child: const Text('No, cancelar'),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: FilledButton(
                  onPressed: busy ? null : () => onDecide(true),
                  style: FilledButton.styleFrom(
                    minimumSize: const Size(0, 44),
                    backgroundColor: AppColors.primaryMid,
                  ),
                  child: const Text('Sí, la realizo'),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
