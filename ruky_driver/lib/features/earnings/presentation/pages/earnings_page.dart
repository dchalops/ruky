import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../../../app/di/providers.dart';
import '../../../../app/theme/app_colors.dart';
import '../../../../core/network/api_exceptions.dart';
import '../../domain/entities/earning_summary.dart';
import '../providers/earnings_provider.dart';

class EarningsPage extends ConsumerWidget {
  const EarningsPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final period = ref.watch(earningsPeriodProvider);
    final earningsAsync = ref.watch(earningsSummaryProvider);
    final payoutsAsync = ref.watch(payoutsProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('Ganancias')),
      body: earningsAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(child: Text('Error: $e')),
        data: (summary) {
          return SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                // Period selector
                SegmentedButton<EarningsPeriod>(
                  segments: const [
                    ButtonSegment(
                      value: EarningsPeriod.week,
                      label: Text('Semana'),
                    ),
                    ButtonSegment(
                      value: EarningsPeriod.month,
                      label: Text('Mes'),
                    ),
                  ],
                  selected: {period},
                  onSelectionChanged: (set) {
                    ref.read(earningsPeriodProvider.notifier).state = set.first;
                  },
                ),
                const SizedBox(height: 24),

                // Summary cards
                Row(
                  children: [
                    Expanded(
                      child: _SummaryCard(
                        label: 'Total ganado',
                        value: '\$${summary.totalEarnings.toStringAsFixed(2)}',
                        icon: Icons.payments_rounded,
                        color: AppColors.primaryMid,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: _SummaryCard(
                        label: 'Viajes',
                        value: '${summary.totalTrips}',
                        icon: Icons.directions_bus_rounded,
                        color: AppColors.secondary,
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: _SummaryCard(
                        label: 'Propinas',
                        value: '\$${summary.totalTips.toStringAsFixed(2)}',
                        icon: Icons.volunteer_activism,
                        color: AppColors.accentDark,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                if (summary.commissionDebt > 0)
                  Card(
                    color: Colors.red.shade50,
                    margin: const EdgeInsets.only(bottom: 12),
                    child: ListTile(
                      leading: Icon(Icons.warning_amber, color: Colors.red.shade700),
                      title: Text(
                        'Debes \$${summary.commissionDebt.toStringAsFixed(2)} a Ruky',
                        style: const TextStyle(fontWeight: FontWeight.bold),
                      ),
                      subtitle: const Text(
                        'Es la comisión de las carreras que cobraste en efectivo o por transferencia. '
                        'Págala a Ruky; si superas el tope no podrás conectarte.',
                      ),
                    ),
                  ),
                _BalanceCard(summary: summary),
                const SizedBox(height: 24),

                // Bar chart
                Text(
                  'Ganancias diarias',
                  style: Theme.of(context)
                      .textTheme
                      .titleMedium
                      ?.copyWith(fontWeight: FontWeight.bold),
                ),
                const SizedBox(height: 16),
                SizedBox(
                  height: 200,
                  child: _EarningsChart(
                    dailyData: summary.dailyBreakdown,
                  ),
                ),
                const SizedBox(height: 24),

                // Payout section
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(
                      'Historial de retiros',
                      style: Theme.of(context)
                          .textTheme
                          .titleMedium
                          ?.copyWith(fontWeight: FontWeight.bold),
                    ),
                    ElevatedButton.icon(
                      style: ElevatedButton.styleFrom(
                        minimumSize: const Size(0, 44),
                        padding: const EdgeInsets.symmetric(horizontal: 16),
                      ),
                      onPressed: () => _showPayoutDialog(context, ref, summary),
                      icon: const Icon(Icons.account_balance, size: 18),
                      label: const Text('Solicitar retiro'),
                    ),
                  ],
                ),
                const SizedBox(height: 12),

                payoutsAsync.when(
                  loading: () =>
                      const Center(child: CircularProgressIndicator()),
                  error: (e, _) => Text('Error: $e'),
                  data: (payouts) {
                    if (payouts.isEmpty) {
                      return const Center(
                        child: Padding(
                          padding: EdgeInsets.all(24),
                          child: Text('Sin retiros registrados'),
                        ),
                      );
                    }

                    return Column(
                      children: payouts.map((payout) {
                        final statusColor = switch (payout.status) {
                          'COMPLETED' => AppColors.success,
                          'REJECTED' => AppColors.error,
                          'PROCESSING' => AppColors.accentDark,
                          _ => AppColors.sky,
                        };
                        final statusLabel = switch (payout.status) {
                          'COMPLETED' => 'Completado',
                          'REJECTED' => 'Rechazado',
                          'PROCESSING' => 'En proceso',
                          'PENDING' => 'Pendiente',
                          _ => payout.status,
                        };

                        return Card(
                          margin: const EdgeInsets.only(bottom: 8),
                          child: ListTile(
                            leading: Container(
                              width: 40,
                              height: 40,
                              decoration: BoxDecoration(
                                color: statusColor.withValues(alpha: 0.14),
                                borderRadius: BorderRadius.circular(12),
                              ),
                              child: Icon(
                                Icons.account_balance_wallet,
                                color: statusColor,
                              ),
                            ),
                            title: Text(
                              '\$${payout.amount.toStringAsFixed(2)}',
                              style: const TextStyle(
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                            subtitle: Text(
                              DateFormat('dd/MM/yyyy')
                                  .format(payout.requestedAt),
                            ),
                            trailing: Chip(
                              label: Text(
                                statusLabel,
                                style: TextStyle(
                                  color: statusColor,
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                              backgroundColor:
                                  statusColor.withValues(alpha: 0.1),
                            ),
                          ),
                        );
                      }).toList(),
                    );
                  },
                ),
              ],
            ),
          );
        },
      ),
    );
  }

  void _showPayoutDialog(
    BuildContext context,
    WidgetRef ref,
    EarningSummary summary,
  ) {
    // Not enough to withdraw: explain why instead of asking an amount.
    if (summary.availableBalance < summary.minPayout) {
      showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Aún no puedes retirar'),
          content: Text(
            summary.availableBalance < 0
                ? 'Tu saldo es -\$${summary.availableBalance.abs().toStringAsFixed(2)}: '
                    'en los viajes en efectivo cobraste el valor completo y le debes a Ruky '
                    'la comisión. Se descuenta de tus próximas ganancias pagadas con tarjeta, '
                    'transferencia o saldo, o puedes pagarla en la oficina.'
                : 'El retiro mínimo es \$${summary.minPayout.toStringAsFixed(2)} y tu saldo '
                    'disponible es \$${summary.availableBalance.toStringAsFixed(2)}.'
                    '${summary.pendingBalance > 0 ? ' Tienes \$${summary.pendingBalance.toStringAsFixed(2)} por liberar en las próximas 24 h.' : ''}',
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Entendido')),
          ],
        ),
      );
      return;
    }

    final controller = TextEditingController(
      text: summary.availableBalance.toStringAsFixed(2),
    );
    // Captured now: the page rebuilds while the request runs.
    final messenger = ScaffoldMessenger.of(context);

    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Solicitar retiro'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Disponible para retirar: \$${summary.availableBalance.toStringAsFixed(2)}',
              style: TextStyle(color: Colors.grey[700]),
            ),
            if (summary.pendingBalance > 0)
              Text(
                'Por liberar (24 h): \$${summary.pendingBalance.toStringAsFixed(2)}',
                style: TextStyle(color: Colors.grey[500], fontSize: 12),
              ),
            Text(
              'Mínimo: \$${summary.minPayout.toStringAsFixed(2)}',
              style: TextStyle(color: Colors.grey[500], fontSize: 12),
            ),
            const SizedBox(height: 16),
            TextField(
              controller: controller,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: true),
              decoration: const InputDecoration(
                labelText: 'Monto a retirar',
                prefixText: '\$ ',
              ),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancelar'),
          ),
          ElevatedButton(
            onPressed: () async {
              final amount =
                  double.tryParse(controller.text.replaceAll(',', '.'));
              if (amount == null || amount <= 0) return;
              Navigator.pop(ctx);
              try {
                await ref
                    .read(earningsDatasourceProvider)
                    .requestPayout(amount);
                ref
                  ..invalidate(payoutsProvider)
                  ..invalidate(earningsSummaryProvider);
                messenger.showSnackBar(
                  SnackBar(
                    content: Text(
                      'Retiro de \$${amount.toStringAsFixed(2)} solicitado. '
                      'Lo verás en el historial mientras Ruky lo procesa.',
                    ),
                    backgroundColor: AppColors.success,
                  ),
                );
              } on Object catch (e) {
                messenger.showSnackBar(
                  SnackBar(
                      content: Text(apiErrorMessage(e)),
                      backgroundColor: AppColors.error),
                );
              }
            },
            child: const Text('Solicitar'),
          ),
        ],
      ),
    );
  }
}

class _SummaryCard extends StatelessWidget {
  const _SummaryCard({
    required this.label,
    required this.value,
    required this.icon,
    required this.color,
  });

  final String label;
  final String value;
  final IconData icon;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 14),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            color.withValues(alpha: 0.16),
            color.withValues(alpha: 0.06),
          ],
        ),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: color.withValues(alpha: 0.25)),
      ),
      child: Column(
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: color,
              borderRadius: BorderRadius.circular(12),
              boxShadow: AppColors.softShadow(color),
            ),
            child: Icon(icon, color: AppColors.white, size: 22),
          ),
          const SizedBox(height: 8),
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              value,
              style: Theme.of(context)
                  .textTheme
                  .titleMedium
                  ?.copyWith(fontWeight: FontWeight.w800),
            ),
          ),
          Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              color: AppColors.textMuted,
              fontSize: 11,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}

class _EarningsChart extends StatelessWidget {
  const _EarningsChart({required this.dailyData});

  final List dailyData;

  @override
  Widget build(BuildContext context) {
    if (dailyData.isEmpty) {
      return const Center(child: Text('Sin datos'));
    }

    final maxY = dailyData.fold<double>(
          0.0,
          (max, d) => d.earnings > max ? d.earnings : max,
        ) *
        1.2;

    return BarChart(
      BarChartData(
        alignment: BarChartAlignment.spaceAround,
        maxY: maxY < 1 ? 10 : maxY,
        barTouchData: BarTouchData(
          touchTooltipData: BarTouchTooltipData(
            getTooltipItem: (group, groupIndex, rod, rodIndex) {
              return BarTooltipItem(
                '\$${rod.toY.toStringAsFixed(2)}',
                const TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.bold,
                ),
              );
            },
          ),
        ),
        titlesData: FlTitlesData(
          show: true,
          bottomTitles: AxisTitles(
            sideTitles: SideTitles(
              showTitles: true,
              getTitlesWidget: (value, meta) {
                final idx = value.toInt();
                if (idx < 0 || idx >= dailyData.length) {
                  return const SizedBox.shrink();
                }
                final date = dailyData[idx].date;
                return Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    DateFormat('E').format(date).substring(0, 2),
                    style: const TextStyle(fontSize: 11),
                  ),
                );
              },
            ),
          ),
          leftTitles: AxisTitles(
            sideTitles: SideTitles(
              showTitles: true,
              reservedSize: 40,
              getTitlesWidget: (value, meta) {
                return Text(
                  '\$${value.toInt()}',
                  style: const TextStyle(fontSize: 10),
                );
              },
            ),
          ),
          topTitles:
              const AxisTitles(sideTitles: SideTitles(showTitles: false)),
          rightTitles:
              const AxisTitles(sideTitles: SideTitles(showTitles: false)),
        ),
        gridData: const FlGridData(show: false),
        borderData: FlBorderData(show: false),
        barGroups: List.generate(
          dailyData.length,
          (i) => BarChartGroupData(
            x: i,
            barRods: [
              BarChartRodData(
                toY: dailyData[i].earnings,
                gradient: const LinearGradient(
                  begin: Alignment.bottomCenter,
                  end: Alignment.topCenter,
                  colors: [AppColors.primaryMid, AppColors.secondary],
                ),
                width: 16,
                borderRadius:
                    const BorderRadius.vertical(top: Radius.circular(6)),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// How the withdrawable balance is computed (cash trips explain negatives).
class _BalanceCard extends StatelessWidget {
  const _BalanceCard({required this.summary});

  final EarningSummary summary;

  @override
  Widget build(BuildContext context) {
    final owes = summary.availableBalance < 0;
    Widget row(String label, String value, {bool bold = false, Color? color}) =>
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 3),
          child: Row(
            children: [
              Expanded(
                  child: Text(label,
                      style: TextStyle(
                          fontWeight: bold ? FontWeight.w800 : null))),
              Text(
                value,
                style: TextStyle(
                    fontWeight: bold ? FontWeight.w800 : FontWeight.w600,
                    color: color),
              ),
            ],
          ),
        );
    String money(double v) =>
        '${v < 0 ? '-' : ''}\$${v.abs().toStringAsFixed(2)}';
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            const Text('Tu saldo',
                style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16)),
            const SizedBox(height: 6),
            row('Ganado en el período', money(summary.totalEarnings)),
            if (summary.cashCollected > 0)
              row('Efectivo que ya cobraste', money(-summary.cashCollected),
                  color: AppColors.error),
            if (summary.commission > 0)
              row('Comisión Ruky (incluida)', money(summary.commission),
                  color: Colors.grey[600]),
            if (summary.pendingBalance > 0)
              row('Por liberar (24 h)', money(summary.pendingBalance),
                  color: Colors.grey[600]),
            const Divider(height: 16),
            row(
              owes ? 'Le debes a Ruky' : 'Disponible para retirar',
              money(summary.availableBalance.abs()),
              bold: true,
              color: owes ? AppColors.error : AppColors.success,
            ),
            if (owes)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(
                  'En los viajes en efectivo te quedaste con el valor completo; la comisión de '
                  'Ruky se descuenta de tus próximas ganancias con tarjeta, transferencia o saldo, '
                  'o puedes pagarla en la oficina.',
                  style: TextStyle(fontSize: 12, color: Colors.grey[700]),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
