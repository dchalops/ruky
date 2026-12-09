import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../../app/theme/app_colors.dart';
import '../data/route_offers_repository.dart';
import '../domain/route_offer.dart';
import 'route_offers_providers.dart';

/// A driver's request to move a route they took to another schedule
/// (booking-service `schedule_change_requests`). Only the administration
/// applies it, from the panel; the driver gets a push with the decision.
class ScheduleChange {
  const ScheduleChange({
    required this.id,
    required this.routeName,
    required this.fromDate,
    required this.fromTime,
    required this.toDate,
    required this.toTime,
    required this.reason,
    required this.status,
    required this.createdAt,
    this.adminNote,
  });

  final String id;
  final String routeName;
  final String fromDate; // yyyy-MM-dd
  final String fromTime; // HH:mm
  final String toDate;
  final String toTime;
  final String reason;
  final String status; // PENDING | APPROVED | REJECTED | CANCELLED
  final String? adminNote;
  final DateTime createdAt;

  static String _cut(Object? v, int n) {
    final s = v is String ? v : '';
    return s.length >= n ? s.substring(0, n) : s;
  }

  static String _d(Object? v) => _cut(v, 10);
  static String _t(Object? v) => _cut(v, 5);

  factory ScheduleChange.fromJson(Map<String, dynamic> j) => ScheduleChange(
        id: j['id'] as String,
        routeName: j['routeName'] as String? ?? 'Ruta',
        fromDate: _d(j['fromDate']),
        fromTime: _t(j['fromTime']),
        toDate: _d(j['toDate']),
        toTime: _t(j['toTime']),
        reason: j['reason'] as String? ?? '',
        status: j['status'] as String? ?? 'PENDING',
        adminNote: j['adminNote'] as String?,
        createdAt:
            DateTime.tryParse(j['createdAt'] as String? ?? '') ?? DateTime.now(),
      );
}

final myScheduleChangesProvider =
    FutureProvider.autoDispose<List<ScheduleChange>>((ref) {
  return ref.watch(routeOffersRepositoryProvider).myScheduleChanges();
});

String _dayLabel(String ymd) {
  final d = DateTime.tryParse(ymd);
  if (d == null) return ymd;
  final now = serviceNow();
  final diff = DateTime(d.year, d.month, d.day)
      .difference(DateTime(now.year, now.month, now.day))
      .inDays;
  if (diff == 0) return 'Hoy';
  if (diff == 1) return 'Mañana';
  const names = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  return '${names[d.weekday - 1]} ${d.day}/${d.month}';
}

/// Opens the request form for the unit [trip] of [offer]. Returns true when
/// the request was sent.
Future<bool> showScheduleChangeSheet(
  BuildContext context,
  RouteOffer offer,
  MyOfferTrip trip,
) async {
  final sent = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (_) => _ScheduleChangeSheet(offer: offer, trip: trip),
  );
  return sent == true;
}

class _ScheduleChangeSheet extends ConsumerStatefulWidget {
  const _ScheduleChangeSheet({required this.offer, required this.trip});

  final RouteOffer offer;
  final MyOfferTrip trip;

  @override
  ConsumerState<_ScheduleChangeSheet> createState() =>
      _ScheduleChangeSheetState();
}

class _ScheduleChangeSheetState extends ConsumerState<_ScheduleChangeSheet> {
  late String _date = widget.offer.date;
  String? _scheduleId;
  final _reason = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _reason.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final reason = _reason.text.trim();
    if (_scheduleId == null) {
      setState(() => _error = 'Elige el nuevo horario.');
      return;
    }
    if (reason.length < 10) {
      setState(() => _error = 'Explica el motivo (mínimo 10 caracteres).');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(routeOffersRepositoryProvider).requestScheduleChange(
            widget.trip.tripInstanceId,
            scheduleId: _scheduleId!,
            date: _date,
            reason: reason,
          );
      ref.invalidate(myScheduleChangesProvider);
      if (mounted) Navigator.pop(context, true);
    } on Exception catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = routeOffersErrorMessage(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final o = widget.offer;
    final fmt = DateFormat('yyyy-MM-dd');
    final today = serviceNow();
    final days = List.generate(
      7,
      (i) => fmt.format(DateTime(today.year, today.month, today.day + i)),
    );
    final options = ref.watch(routeOffersProvider(_date));

    return Padding(
      padding: EdgeInsets.only(
        left: 20,
        right: 20,
        top: 20,
        bottom: MediaQuery.of(context).viewInsets.bottom + 20,
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text(
              'Solicitar cambio de horario',
              style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 6),
            Text(
              '${o.shortName ?? o.routeName} · ${_dayLabel(o.date)} ${o.departureTime}\n'
              'La administración revisa tu justificación y, si la aprueba, tu unidad y sus '
              '${widget.trip.passengers} pasajero(s) pasan al nuevo horario. Mientras tanto mantienes el actual.',
              style: const TextStyle(color: AppColors.textMuted, height: 1.35),
            ),
            const SizedBox(height: 16),
            const Text('Día', style: TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            Wrap(
              spacing: 8,
              runSpacing: 6,
              children: [
                for (final d in days)
                  ChoiceChip(
                    label: Text(_dayLabel(d)),
                    selected: d == _date,
                    onSelected: (_) => setState(() {
                      _date = d;
                      _scheduleId = null;
                    }),
                  ),
              ],
            ),
            const SizedBox(height: 14),
            const Text('Nuevo horario',
                style: TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 6),
            options.when(
              loading: () => const Padding(
                padding: EdgeInsets.all(12),
                child: Center(child: CircularProgressIndicator()),
              ),
              error: (e, _) => Text(routeOffersErrorMessage(e)),
              data: (all) {
                final choices = all
                    .where((x) =>
                        x.routeId == o.routeId &&
                        x.applicationOpen &&
                        !x.taken &&
                        !(x.scheduleId == o.scheduleId && x.date == o.date))
                    .toList();
                if (choices.isEmpty) {
                  return const Text(
                    'No hay otros horarios de esta ruta ese día. Prueba otro día.',
                    style: TextStyle(color: AppColors.textMuted),
                  );
                }
                return Wrap(
                  spacing: 8,
                  runSpacing: 6,
                  children: [
                    for (final c in choices)
                      ChoiceChip(
                        label: Text(c.departureTime),
                        selected: _scheduleId == c.scheduleId,
                        onSelected: (_) =>
                            setState(() => _scheduleId = c.scheduleId),
                      ),
                  ],
                );
              },
            ),
            const SizedBox(height: 14),
            TextField(
              controller: _reason,
              maxLines: 3,
              maxLength: 500,
              textCapitalization: TextCapitalization.sentences,
              decoration: const InputDecoration(
                labelText: 'Justificación',
                hintText: 'Ej.: tengo una cita médica a esa hora',
                border: OutlineInputBorder(),
              ),
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text(_error!,
                    style: const TextStyle(color: AppColors.error)),
              ),
            SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                onPressed: _busy ? null : _send,
                icon: _busy
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                            strokeWidth: 2, color: Colors.white),
                      )
                    : const Icon(Icons.send),
                label: const Text('Enviar solicitud'),
                style:
                    FilledButton.styleFrom(minimumSize: const Size(0, 48)),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// "Mis cambios de horario": the driver's requests and their decisions.
class ScheduleChangesPage extends ConsumerWidget {
  const ScheduleChangesPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final list = ref.watch(myScheduleChangesProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Mis cambios de horario')),
      body: RefreshIndicator(
        onRefresh: () async => ref.invalidate(myScheduleChangesProvider),
        child: list.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (e, _) => ListView(children: [
            Padding(
              padding: const EdgeInsets.all(24),
              child: Text(routeOffersErrorMessage(e)),
            ),
          ]),
          data: (items) => items.isEmpty
              ? ListView(children: const [
                  Padding(
                    padding: EdgeInsets.all(32),
                    child: Text(
                      'Aún no has pedido cambios de horario. Hazlo desde Rutas, en un horario que hayas tomado.',
                      textAlign: TextAlign.center,
                      style: TextStyle(color: AppColors.textMuted),
                    ),
                  ),
                ])
              : ListView.separated(
                  padding: const EdgeInsets.all(16),
                  itemCount: items.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 10),
                  itemBuilder: (_, i) => _ChangeCard(change: items[i]),
                ),
        ),
      ),
    );
  }
}

class _ChangeCard extends StatelessWidget {
  const _ChangeCard({required this.change});

  final ScheduleChange change;

  @override
  Widget build(BuildContext context) {
    final (label, color, icon) = switch (change.status) {
      'APPROVED' => ('Aprobado', AppColors.primaryMid, Icons.check_circle),
      'REJECTED' => ('Rechazado', AppColors.error, Icons.cancel),
      'CANCELLED' => ('Cancelado', AppColors.textMuted, Icons.block),
      _ => ('En revisión', AppColors.accentDark, Icons.hourglass_top),
    };
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(icon, color: color, size: 20),
                const SizedBox(width: 6),
                Text(label,
                    style: TextStyle(color: color, fontWeight: FontWeight.w800)),
                const Spacer(),
                Text(DateFormat('dd/MM HH:mm').format(change.createdAt.toLocal()),
                    style: const TextStyle(
                        fontSize: 12, color: AppColors.textMuted)),
              ],
            ),
            const SizedBox(height: 6),
            Text(change.routeName,
                style: const TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text(
              '${_dayLabel(change.fromDate)} ${change.fromTime}  →  ${_dayLabel(change.toDate)} ${change.toTime}',
              style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600),
            ),
            const SizedBox(height: 4),
            Text('Motivo: ${change.reason}',
                style: const TextStyle(color: AppColors.textMuted)),
            if (change.adminNote != null && change.adminNote!.isNotEmpty)
              Text('Administración: ${change.adminNote}',
                  style: const TextStyle(fontStyle: FontStyle.italic)),
          ],
        ),
      ),
    );
  }
}
