import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/di/providers.dart';
import '../../app/theme/app_colors.dart';
import '../../app/theme/app_text_styles.dart';
import 'wallet.dart';

/// One loyalty promotion with the passenger's progress
/// (payment-service `GET /api/v1/payments/promotions/me`).
class PromotionProgress {
  const PromotionProgress({
    required this.name,
    required this.description,
    required this.type,
    required this.threshold,
    required this.progress,
    required this.remaining,
    required this.completed,
    this.rewardAmount,
  });

  final String name;
  final String? description;
  final String type;
  final int threshold;
  final int progress;
  final int remaining;
  final bool completed;
  final double? rewardAmount;

  String get rewardText => switch (type) {
        'PASSENGER_PRIVATE_RIDE_CREDIT' =>
          'una carrera privada gratis hasta \$${(rewardAmount ?? 0).toStringAsFixed(2)}',
        _ => rewardAmount != null
            ? '\$${rewardAmount!.toStringAsFixed(2)} de saldo'
            : 'una ruta gratis',
      };
}

class RideVoucher {
  const RideVoucher({required this.amount, required this.expiresAt});

  final double amount;
  final DateTime? expiresAt;
}

class MyPromotions {
  const MyPromotions({required this.promotions, required this.vouchers});

  final List<PromotionProgress> promotions;
  final List<RideVoucher> vouchers;

  factory MyPromotions.fromJson(Map<String, dynamic> j) => MyPromotions(
        promotions: [
          for (final p in (j['promotions'] as List? ?? const [])
              .cast<Map<String, dynamic>>())
            PromotionProgress(
              name: p['name'] as String? ?? '',
              description: p['description'] as String?,
              type: p['type'] as String? ?? '',
              threshold: (p['threshold'] as num?)?.toInt() ?? 1,
              progress: (p['progress'] as num?)?.toInt() ?? 0,
              remaining: (p['remaining'] as num?)?.toInt() ?? 0,
              completed: p['completed'] as bool? ?? false,
              rewardAmount: (p['rewardAmount'] as num?)?.toDouble(),
            ),
        ],
        vouchers: [
          for (final v in (j['rideVouchers'] as List? ?? const [])
              .cast<Map<String, dynamic>>())
            RideVoucher(
              amount: (v['amount'] as num?)?.toDouble() ?? 0,
              expiresAt: DateTime.tryParse(v['expiresAt'] as String? ?? ''),
            ),
        ],
      );
}

final myPromotionsProvider =
    FutureProvider.autoDispose<MyPromotions>((ref) async {
  final res = await ref
      .watch(dioProvider)
      .get<Map<String, dynamic>>('/api/v1/payments/promotions/me');
  return MyPromotions.fromJson(res.data!);
});

/// Promotions with progress bars and private-ride vouchers ("Mi saldo").
class PromotionsSection extends ConsumerWidget {
  const PromotionsSection({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final promos = ref.watch(myPromotionsProvider).valueOrNull;
    if (promos == null ||
        (promos.promotions.isEmpty && promos.vouchers.isEmpty)) {
      return const SizedBox.shrink();
    }
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Promociones', style: AppTextStyles.titleMedium),
          const SizedBox(height: 8),
          for (final v in promos.vouchers) VoucherCard(voucher: v),
          for (final p in promos.promotions)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        const Icon(Icons.card_giftcard, color: AppColors.coral),
                        const SizedBox(width: 8),
                        Expanded(
                            child:
                                Text(p.name, style: AppTextStyles.titleMedium)),
                        Text('${p.progress}/${p.threshold}'),
                      ],
                    ),
                    const SizedBox(height: 8),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(6),
                      child: LinearProgressIndicator(
                        value: p.threshold == 0 ? 0 : p.progress / p.threshold,
                        minHeight: 8,
                        backgroundColor: AppColors.grey100,
                        color: AppColors.coral,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      p.completed
                          ? '¡Ya ganaste ${p.rewardText}!'
                          : 'Te ${p.remaining == 1 ? 'falta 1 ruta' : 'faltan ${p.remaining} rutas'} '
                              'para ganar ${p.rewardText}.',
                      style: AppTextStyles.bodySmall,
                    ),
                    if (p.description?.isNotEmpty == true)
                      Padding(
                        padding: const EdgeInsets.only(top: 4),
                        child: Text(
                          p.description!,
                          style: AppTextStyles.bodySmall
                              .copyWith(color: AppColors.grey500),
                        ),
                      ),
                  ],
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// "Carrera privada gratis hasta $X" (also shown when requesting a ride).
class VoucherCard extends StatelessWidget {
  const VoucherCard({required this.voucher, super.key});

  final RideVoucher voucher;

  @override
  Widget build(BuildContext context) {
    return Card(
      color: AppColors.successContainer,
      child: ListTile(
        leading: const Icon(Icons.local_taxi, color: AppColors.success),
        title: Text(
            'Carrera privada gratis hasta \$${voucher.amount.toStringAsFixed(2)}'),
        subtitle: Text(
          'Se descuenta sola al terminar tu próxima carrera'
          '${voucher.expiresAt != null ? ' · vence el ${quitoDate(voucher.expiresAt!)}' : ''}.',
        ),
      ),
    );
  }
}
