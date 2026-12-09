import 'dart:async';

import 'package:flutter/material.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../domain/entities/dispatch_quote.dart';

/// How the passenger pays a ride: always to the driver (no card gateway).
/// Ids are payment-service's fixed methods (CASH / TRANSFER).
enum RidePayment {
  cash('ca540000-0000-4000-8000-000000000000', 'Efectivo', Icons.payments_outlined),
  transfer('7a540000-0000-4000-8000-000000000000', 'Transferencia', Icons.account_balance_outlined);

  const RidePayment(this.methodId, this.label, this.icon);
  final String methodId;
  final String label;
  final IconData icon;
}

class QuoteCard extends StatefulWidget {
  const QuoteCard({
    required this.quote,
    required this.onConfirm,
    this.isLoading = false,
    super.key,
  });

  final DispatchQuote quote;

  /// Called with the payment the passenger chose.
  final ValueChanged<RidePayment> onConfirm;
  final bool isLoading;

  @override
  State<QuoteCard> createState() => _QuoteCardState();
}

class _QuoteCardState extends State<QuoteCard> {
  Timer? _expiryTimer;
  int _remainingSeconds = 0;
  bool _isExpanded = false;
  RidePayment _payment = RidePayment.cash;

  @override
  void initState() {
    super.initState();
    _startExpiryCountdown();
  }

  @override
  void didUpdateWidget(covariant QuoteCard oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.quote.quoteId != widget.quote.quoteId) {
      _expiryTimer?.cancel();
      _startExpiryCountdown();
    }
  }

  @override
  void dispose() {
    _expiryTimer?.cancel();
    super.dispose();
  }

  void _startExpiryCountdown() {
    final now = DateTime.now();
    final diff = widget.quote.expiresAt.difference(now);
    _remainingSeconds = diff.inSeconds.clamp(0, 999);

    _expiryTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      setState(() {
        _remainingSeconds = (_remainingSeconds - 1).clamp(0, 999);
      });
      if (_remainingSeconds <= 0) {
        _expiryTimer?.cancel();
      }
    });
  }

  bool get _isExpired => _remainingSeconds <= 0;

  String _formatDuration(int totalSeconds) {
    final minutes = totalSeconds ~/ 60;
    final seconds = totalSeconds % 60;
    if (minutes > 0) {
      return '${minutes}min ${seconds}s';
    }
    return '${seconds}s';
  }

  @override
  Widget build(BuildContext context) {
    final quote = widget.quote;
    final hasSurge = quote.surgeMultiplier > 1.0;

    return Container(
      margin: const EdgeInsets.all(16),
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: AppColors.white,
        borderRadius: BorderRadius.circular(16),
        boxShadow: [
          BoxShadow(
            color: AppColors.black.withValues(alpha: 0.1),
            blurRadius: 12,
            offset: const Offset(0, -4),
          ),
        ],
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          // Header row: ETA and trip duration
          Row(
            children: [
              // Pickup ETA
              _InfoChip(
                icon: Icons.local_taxi,
                label: '${(quote.pickupETASeconds / 60).ceil()} min',
                sublabel: 'Llegada',
              ),
              const SizedBox(width: 16),
              // Trip duration
              _InfoChip(
                icon: Icons.schedule,
                label: _formatDuration(quote.tripDurationSeconds),
                sublabel: 'Viaje',
              ),
              const SizedBox(width: 16),
              // Distance
              _InfoChip(
                icon: Icons.straighten,
                label: '${quote.distanceKm.toStringAsFixed(1)} km',
                sublabel: 'Distancia',
              ),
            ],
          ),

          const SizedBox(height: 16),
          const Divider(height: 1),
          const SizedBox(height: 16),

          // Fare row
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              // Fare amount
              Text(
                '\$${quote.fare.toStringAsFixed(2)}',
                style: AppTextStyles.headlineLarge.copyWith(
                  color: AppColors.black,
                ),
              ),
              const SizedBox(width: 4),
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Text(
                  quote.currency,
                  style: AppTextStyles.bodyMedium.copyWith(
                    color: AppColors.grey500,
                  ),
                ),
              ),
              const Spacer(),
              // Surge badge
              if (hasSurge)
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 10,
                    vertical: 4,
                  ),
                  decoration: BoxDecoration(
                    color: AppColors.error.withValues(alpha: 0.1),
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(
                      color: AppColors.error.withValues(alpha: 0.3),
                    ),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(
                        Icons.bolt,
                        size: 16,
                        color: AppColors.error,
                      ),
                      const SizedBox(width: 2),
                      Text(
                        'x${quote.surgeMultiplier.toStringAsFixed(1)}',
                        style: AppTextStyles.labelLarge.copyWith(
                          color: AppColors.error,
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),

          const SizedBox(height: 12),

          // Expandable breakdown
          GestureDetector(
            onTap: () => setState(() => _isExpanded = !_isExpanded),
            child: Row(
              children: [
                Text(
                  'Ver detalle de tarifa',
                  style: AppTextStyles.bodySmall.copyWith(
                    color: AppColors.primary,
                  ),
                ),
                Icon(
                  _isExpanded
                      ? Icons.keyboard_arrow_up
                      : Icons.keyboard_arrow_down,
                  size: 18,
                  color: AppColors.primary,
                ),
              ],
            ),
          ),

          if (_isExpanded) ...[
            const SizedBox(height: 8),
            _BreakdownRow(
                label: 'Tarifa base', amount: quote.breakdown.baseFare),
            _BreakdownRow(
              label: 'Cargo por km',
              amount: quote.breakdown.perKmCharge,
            ),
            _BreakdownRow(
              label: 'Cargo por min',
              amount: quote.breakdown.perMinCharge,
            ),
            if (quote.breakdown.surgeCharge > 0)
              _BreakdownRow(
                label: 'Cargo por demanda',
                amount: quote.breakdown.surgeCharge,
              ),
            if (quote.breakdown.nightSurcharge > 0)
              _BreakdownRow(
                label: 'Recargo nocturno',
                amount: quote.breakdown.nightSurcharge,
              ),
            if (quote.breakdown.airportFee > 0)
              _BreakdownRow(
                label: 'Tarifa aeropuerto',
                amount: quote.breakdown.airportFee,
              ),
            if (quote.breakdown.platformFee > 0)
              _BreakdownRow(
                label: 'Tarifa plataforma',
                amount: quote.breakdown.platformFee,
              ),
          ],

          const SizedBox(height: 16),

          // Expiry countdown
          Center(
            child: Text(
              _isExpired
                  ? 'Cotizacion expirada'
                  : 'Expira en ${_formatDuration(_remainingSeconds)}',
              style: AppTextStyles.bodySmall.copyWith(
                color: _isExpired
                    ? AppColors.error
                    : _remainingSeconds <= 15
                        ? AppColors.warning
                        : AppColors.grey500,
              ),
            ),
          ),

          const SizedBox(height: 12),

          // How the passenger pays (to the driver, at the end of the ride)
          Text('¿Cómo pagas?', style: AppTextStyles.labelLarge),
          const SizedBox(height: 6),
          SegmentedButton<RidePayment>(
            segments: [
              for (final p in RidePayment.values)
                ButtonSegment(value: p, label: Text(p.label), icon: Icon(p.icon)),
            ],
            selected: {_payment},
            onSelectionChanged: (s) => setState(() => _payment = s.first),
            showSelectedIcon: false,
          ),
          const SizedBox(height: 4),
          Text(
            _payment == RidePayment.cash
                ? 'Pagas en efectivo al conductor al terminar la carrera.'
                : 'Transfieres al conductor al terminar: pídele sus datos bancarios en el chat.',
            style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey500),
          ),
          const SizedBox(height: 12),

          // CTA button
          SizedBox(
            width: double.infinity,
            child: AppButton(
              label: 'Solicitar taxi',
              isLoading: widget.isLoading,
              onPressed: _isExpired ? null : () => widget.onConfirm(_payment),
            ),
          ),
        ],
      ),
    );
  }
}

class _InfoChip extends StatelessWidget {
  const _InfoChip({
    required this.icon,
    required this.label,
    required this.sublabel,
  });

  final IconData icon;
  final String label;
  final String sublabel;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Column(
        children: [
          Icon(icon, size: 24, color: AppColors.primary),
          const SizedBox(height: 4),
          Text(
            label,
            style: AppTextStyles.labelLarge,
            textAlign: TextAlign.center,
          ),
          Text(
            sublabel,
            style: AppTextStyles.bodySmall.copyWith(
              color: AppColors.grey500,
            ),
            textAlign: TextAlign.center,
          ),
        ],
      ),
    );
  }
}

class _BreakdownRow extends StatelessWidget {
  const _BreakdownRow({
    required this.label,
    required this.amount,
  });

  final String label;
  final double amount;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 2),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(
            label,
            style: AppTextStyles.bodySmall.copyWith(
              color: AppColors.grey700,
            ),
          ),
          Text(
            '\$${amount.toStringAsFixed(2)}',
            style: AppTextStyles.bodySmall.copyWith(
              color: AppColors.grey700,
              fontWeight: FontWeight.w500,
            ),
          ),
        ],
      ),
    );
  }
}
