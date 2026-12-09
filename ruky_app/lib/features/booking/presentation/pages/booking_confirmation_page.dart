import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/widgets/app_button.dart';
import '../providers/booking_provider.dart';

/// Shown after `POST /bookings`. The booking starts in PENDING_PAYMENT; the
/// payment saga then confirms it (cash or approved card) or cancels it
/// (CANCELLED_SYSTEM, e.g. card declined), so the page follows its status.
class BookingConfirmationPage extends ConsumerWidget {
  const BookingConfirmationPage({required this.bookingId, super.key});

  final String bookingId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context)!;
    final status = ref.watch(bookingPaymentStatusProvider(bookingId));
    final raw = status.valueOrNull;

    final Widget content;
    if ((raw == null && status.isLoading) || raw == pendingPaymentStatus) {
      content = const _Processing();
    } else if (raw == 'CANCELLED_SYSTEM') {
      content = _PaymentFailed(bookingId: bookingId);
    } else {
      // Confirmed — or the status could not be read: the booking exists.
      content = _Confirmed(bookingId: bookingId, l10n: l10n);
    }

    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: content,
        ),
      ),
    );
  }
}

class _Processing extends StatelessWidget {
  const _Processing();

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        const SizedBox(
          width: 72,
          height: 72,
          child: CircularProgressIndicator(strokeWidth: 6),
        ),
        const SizedBox(height: 32),
        const Text(
          'Procesando el pago...',
          style: AppTextStyles.headlineLarge,
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 8),
        Text(
          'Estamos confirmando tu reserva.',
          style: AppTextStyles.bodyMedium.copyWith(color: AppColors.grey500),
          textAlign: TextAlign.center,
        ),
      ],
    );
  }
}

class _Confirmed extends StatelessWidget {
  const _Confirmed({required this.bookingId, required this.l10n});

  final String bookingId;
  final AppLocalizations l10n;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        const Icon(Icons.check_circle, size: 96, color: AppColors.success),
        const SizedBox(height: 24),
        Text(
          l10n.bookingConfirmed,
          style: AppTextStyles.headlineLarge,
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 8),
        Text(
          l10n.bookingId(bookingId),
          style: AppTextStyles.bodyMedium.copyWith(color: AppColors.grey500),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 48),
        AppButton(
          label: l10n.goToTracking,
          onPressed: () => context.go('/tracking/$bookingId'),
        ),
        const SizedBox(height: 12),
        AppButton(
          label: l10n.goHome,
          variant: AppButtonVariant.secondary,
          onPressed: () => context.go('/home'),
        ),
      ],
    );
  }
}

class _PaymentFailed extends StatelessWidget {
  const _PaymentFailed({required this.bookingId});

  final String bookingId;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        const Icon(Icons.error_outline, size: 96, color: AppColors.error),
        const SizedBox(height: 24),
        const Text(
          'No pudimos procesar el pago',
          style: AppTextStyles.headlineLarge,
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 8),
        Text(
          'Tu reserva fue cancelada y no se realizó ningún cobro. '
          'Revisa tu tarjeta o paga en efectivo.',
          style: AppTextStyles.bodyMedium.copyWith(color: AppColors.grey500),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 48),
        AppButton(
          label: 'Métodos de pago',
          onPressed: () => context.go('/payment-methods'),
        ),
        const SizedBox(height: 12),
        AppButton(
          label: 'Ir al inicio',
          variant: AppButtonVariant.secondary,
          onPressed: () => context.go('/home'),
        ),
      ],
    );
  }
}
