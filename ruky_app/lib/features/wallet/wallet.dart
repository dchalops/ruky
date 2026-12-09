import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../app/di/providers.dart';
import '../../app/theme/app_colors.dart';
import '../../app/theme/app_text_styles.dart';
import 'promotions.dart';

/// Rules set by staff (panel → Configuración → Parámetros).
class WalletRules {
  const WalletRules(
      {required this.cancelCreditMinHours, required this.creditValidDays});

  final int cancelCreditMinHours;
  final int creditValidDays;

  factory WalletRules.fromJson(Map<String, dynamic>? j) => WalletRules(
        cancelCreditMinHours:
            (j?['cancelCreditMinHours'] as num?)?.toInt() ?? 3,
        creditValidDays: (j?['creditValidDays'] as num?)?.toInt() ?? 30,
      );
}

class WalletCredit {
  const WalletCredit(
      {required this.remaining, required this.description, this.expiresAt});

  final double remaining;
  final String description;
  final DateTime? expiresAt;
}

class WalletMovement {
  const WalletMovement({
    required this.type,
    required this.amount,
    required this.description,
    required this.createdAt,
  });

  final String type;
  final double amount;
  final String description;
  final DateTime createdAt;
}

/// payment-service `GET /api/v1/payments/wallet/me`.
class WalletSummary {
  const WalletSummary({
    required this.balance,
    required this.rules,
    required this.credits,
    required this.movements,
  });

  final double balance;
  final WalletRules rules;
  final List<WalletCredit> credits;
  final List<WalletMovement> movements;

  factory WalletSummary.fromJson(Map<String, dynamic> j) => WalletSummary(
        balance: (j['balance'] as num?)?.toDouble() ?? 0,
        rules: WalletRules.fromJson(j['rules'] as Map<String, dynamic>?),
        credits: [
          for (final c in (j['credits'] as List? ?? const [])
              .cast<Map<String, dynamic>>())
            WalletCredit(
              remaining: (c['remaining'] as num?)?.toDouble() ?? 0,
              description: c['description'] as String? ?? '',
              expiresAt: DateTime.tryParse(c['expiresAt'] as String? ?? ''),
            ),
        ],
        movements: [
          for (final m in (j['movements'] as List? ?? const [])
              .cast<Map<String, dynamic>>())
            WalletMovement(
              type: m['type'] as String? ?? '',
              amount: (m['amount'] as num?)?.toDouble() ?? 0,
              description: m['description'] as String? ?? '',
              createdAt: DateTime.tryParse(m['createdAt'] as String? ?? '') ??
                  DateTime.now(),
            ),
        ],
      );
}

final walletSummaryProvider =
    FutureProvider.autoDispose<WalletSummary>((ref) async {
  final res = await ref
      .watch(dioProvider)
      .get<Map<String, dynamic>>('/api/v1/payments/wallet/me');
  return WalletSummary.fromJson(res.data!);
});

/// Dates shown in Quito time (UTC-5) regardless of the phone's zone.
String quitoDate(DateTime utc, {bool withTime = false}) {
  final q = utc.toUtc().subtract(const Duration(hours: 5));
  return DateFormat(withTime ? "d MMM yyyy, HH:mm" : 'd MMM yyyy', 'es')
      .format(q);
}

/// "Mi saldo": balance, credits with their expiry, history and the rules.
class WalletPage extends ConsumerWidget {
  const WalletPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(walletSummaryProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Mi saldo')),
      body: async.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('No se pudo cargar tu saldo'),
              TextButton(
                onPressed: () => ref.invalidate(walletSummaryProvider),
                child: const Text('Reintentar'),
              ),
            ],
          ),
        ),
        data: (w) => RefreshIndicator(
          onRefresh: () async => ref.invalidate(walletSummaryProvider),
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Container(
                padding: const EdgeInsets.all(20),
                decoration: BoxDecoration(
                  gradient: AppColors.primaryGradient,
                  borderRadius: BorderRadius.circular(20),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Saldo a favor',
                      style: AppTextStyles.bodyMedium
                          .copyWith(color: AppColors.white),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      '\$${w.balance.toStringAsFixed(2)}',
                      style: const TextStyle(
                        fontSize: 40,
                        fontWeight: FontWeight.w800,
                        color: AppColors.white,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      w.balance > 0
                          ? 'Úsalo al reservar: elige «Saldo a favor» como forma de pago.'
                          : 'Aún no tienes saldo.',
                      style: AppTextStyles.bodySmall.copyWith(
                        color: AppColors.white.withValues(alpha: 0.9),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),
              const PromotionsSection(),
              _RulesCard(rules: w.rules),
              if (w.credits.isNotEmpty) ...[
                const SizedBox(height: 20),
                Text('Vencimientos', style: AppTextStyles.titleMedium),
                const SizedBox(height: 6),
                for (final c in w.credits)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: const CircleAvatar(
                      backgroundColor: AppColors.warningContainer,
                      child: Icon(Icons.schedule, color: AppColors.warning),
                    ),
                    title: Text('\$${c.remaining.toStringAsFixed(2)}'),
                    subtitle: Text(
                      c.expiresAt != null
                          ? 'Vence el ${quitoDate(c.expiresAt!)}'
                          : c.description,
                    ),
                  ),
              ],
              const SizedBox(height: 20),
              Text('Movimientos', style: AppTextStyles.titleMedium),
              const SizedBox(height: 6),
              if (w.movements.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 16),
                  child: Text(
                    'Sin movimientos todavía.',
                    style: AppTextStyles.bodyMedium
                        .copyWith(color: AppColors.grey500),
                  ),
                ),
              for (final m in w.movements)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: CircleAvatar(
                    backgroundColor: m.amount >= 0
                        ? AppColors.successContainer
                        : AppColors.grey100,
                    child: Icon(
                      m.amount >= 0 ? Icons.add : Icons.remove,
                      color:
                          m.amount >= 0 ? AppColors.success : AppColors.grey700,
                    ),
                  ),
                  title: Text(m.description,
                      maxLines: 2, overflow: TextOverflow.ellipsis),
                  subtitle: Text(quitoDate(m.createdAt, withTime: true)),
                  trailing: Text(
                    '${m.amount >= 0 ? '+' : '−'}\$${m.amount.abs().toStringAsFixed(2)}',
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      color:
                          m.amount >= 0 ? AppColors.success : AppColors.grey700,
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _RulesCard extends StatelessWidget {
  const _RulesCard({required this.rules});

  final WalletRules rules;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppColors.infoContainer.withValues(alpha: 0.6),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.info_outline, color: AppColors.info),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              cancellationRuleText(rules),
              style: AppTextStyles.bodySmall,
            ),
          ),
        ],
      ),
    );
  }
}

/// Shared by the wallet page and the cancel-booking dialog.
String cancellationRuleText(WalletRules r) =>
    'Si cancelas una reserva pagada con al menos ${r.cancelCreditMinHours} h de '
    'anticipación, el valor queda como saldo a favor por ${r.creditValidDays} días '
    'para tu próxima ruta. Si cancelas con menos tiempo, o no usas el saldo a '
    'tiempo, se pierde. Si Ruky cancela el viaje, recibes todo el valor como saldo.';
