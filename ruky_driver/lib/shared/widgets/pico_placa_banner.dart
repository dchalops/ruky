import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/di/providers.dart';

/// Today's pico y placa (Quito) for the driver's vehicle, from catalog
/// `GET /api/v1/vehicles/me/pico-placa`. null = nothing to show.
class PicoPlacaToday {
  const PicoPlacaToday({required this.activeNow, required this.message});

  final bool activeNow;
  final String message;
}

final picoPlacaTodayProvider =
    FutureProvider.autoDispose<PicoPlacaToday?>((ref) async {
  // Re-check every 5 min: the alert turns red when the restriction starts.
  final timer = Timer(const Duration(minutes: 5), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  try {
    final res = await ref
        .watch(dioProvider)
        .get<Map<String, dynamic>>('/api/v1/vehicles/me/pico-placa');
    final d = res.data ?? const {};
    final message = d['message'] as String?;
    if (d['restrictedToday'] != true || message == null) return null;
    return PicoPlacaToday(activeNow: d['activeNow'] != null, message: message);
  } on Object {
    return null; // no vehicle yet / server without this endpoint
  }
});

/// Alert on the driver's Home: amber the day of the restriction, red while it
/// is in force (connecting and taking trips are refused by the server).
class PicoPlacaBanner extends ConsumerWidget {
  const PicoPlacaBanner({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final info = ref.watch(picoPlacaTodayProvider).valueOrNull;
    if (info == null) return const SizedBox.shrink();
    final color = info.activeNow ? Colors.red.shade700 : Colors.orange.shade800;
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.6)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.no_crash_outlined, color: color),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  info.activeNow
                      ? 'Pico y placa ahora'
                      : 'Hoy tienes pico y placa',
                  style: TextStyle(fontWeight: FontWeight.bold, color: color),
                ),
                const SizedBox(height: 2),
                Text(info.message),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
