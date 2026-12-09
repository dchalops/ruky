import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/di/providers.dart';
import '../../app/theme/app_colors.dart';

/// A driver promotion with progress (payment-service
/// `GET /api/v1/payments/promotions/me`, driver token).
class DriverPromotion {
  const DriverPromotion({
    required this.name,
    required this.type,
    required this.threshold,
    required this.progress,
    required this.remaining,
    required this.completed,
    required this.monthly,
    this.rewardAmount,
    this.rewardDays,
  });

  final String name;
  final String type;
  final int threshold;
  final int progress;
  final int remaining;
  final bool completed;
  final bool monthly;
  final double? rewardAmount;
  final int? rewardDays;

  String get rewardText => type == 'DRIVER_COMMISSION_DISCOUNT'
      ? 'comisión de ${((rewardAmount ?? 0) * 100).round()} % por $rewardDays días'
      : '$rewardDays días de suscripción gratis';
}

class DriverPromotions {
  const DriverPromotions(
      {required this.items, this.commissionPct, this.commissionUntil});

  final List<DriverPromotion> items;
  final double? commissionPct;
  final DateTime? commissionUntil;
}

final driverPromotionsProvider =
    FutureProvider.autoDispose<DriverPromotions>((ref) async {
  final res = await ref
      .watch(dioProvider)
      .get<Map<String, dynamic>>('/api/v1/payments/promotions/me');
  final j = res.data!;
  final commission = j['commission'] as Map<String, dynamic>?;
  return DriverPromotions(
    items: [
      for (final p in (j['promotions'] as List? ?? const [])
          .cast<Map<String, dynamic>>())
        DriverPromotion(
          name: p['name'] as String? ?? '',
          type: p['type'] as String? ?? '',
          threshold: (p['threshold'] as num?)?.toInt() ?? 1,
          progress: (p['progress'] as num?)?.toInt() ?? 0,
          remaining: (p['remaining'] as num?)?.toInt() ?? 0,
          completed: p['completed'] as bool? ?? false,
          monthly: p['period'] == 'MONTH',
          rewardAmount: (p['rewardAmount'] as num?)?.toDouble(),
          rewardDays: (p['rewardDays'] as num?)?.toInt(),
        ),
    ],
    commissionPct: (commission?['platformPct'] as num?)?.toDouble(),
    commissionUntil:
        DateTime.tryParse(commission?['validUntil'] as String? ?? ''),
  );
});

/// Inicio: active promotions with progress and the current reward.
class DriverPromotionsCard extends ConsumerWidget {
  const DriverPromotionsCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(driverPromotionsProvider).valueOrNull;
    if (data == null || (data.items.isEmpty && data.commissionPct == null)) {
      return const SizedBox.shrink();
    }
    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Row(
              children: [
                Icon(Icons.card_giftcard, color: AppColors.accentDark),
                SizedBox(width: 8),
                Text('Promociones',
                    style:
                        TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
              ],
            ),
            if (data.commissionPct != null) ...[
              const SizedBox(height: 8),
              Text(
                'Premio activo: comisión de ${(data.commissionPct! * 100).round()} %'
                '${data.commissionUntil != null ? ' hasta el ${_date(data.commissionUntil!)}' : ''}.',
                style: const TextStyle(
                    color: AppColors.success, fontWeight: FontWeight.w700),
              ),
            ],
            for (final p in data.items) ...[
              const SizedBox(height: 10),
              Text(p.name, style: const TextStyle(fontWeight: FontWeight.w700)),
              const SizedBox(height: 4),
              ClipRRect(
                borderRadius: BorderRadius.circular(6),
                child: LinearProgressIndicator(
                  value: p.threshold == 0 ? 0 : p.progress / p.threshold,
                  minHeight: 7,
                  color: AppColors.accentDark,
                  backgroundColor: AppColors.accentContainer,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                p.completed
                    ? '¡Ganaste ${p.rewardText}!'
                    : '${p.progress}/${p.threshold} rutas${p.monthly ? ' este mes' : ''} · '
                        'te ${p.remaining == 1 ? 'falta 1' : 'faltan ${p.remaining}'} para ganar ${p.rewardText}.',
                style: const TextStyle(fontSize: 12.5),
              ),
            ],
          ],
        ),
      ),
    );
  }

  static String _date(DateTime utc) {
    final q = utc.toUtc().subtract(const Duration(hours: 5));
    return '${q.day}/${q.month}';
  }
}
