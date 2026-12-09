import 'package:flutter/material.dart';

import '../../app/theme/app_colors.dart';
import '../../features/auth_driver/domain/entities/driver.dart';

/// Shown when the driver app is disabled: monthly subscription unpaid or an
/// administrative block. The message is the one written by the admin.
class AccessBlockedCard extends StatelessWidget {
  const AccessBlockedCard(
      {required this.driver, this.compact = false, super.key});

  final Driver driver;
  final bool compact;

  static String titleFor(String? reason) => switch (reason) {
        'SUBSCRIPTION_UNPAID' => 'Suscripción mensual pendiente',
        'PAYMENT_PENDING' => 'Cuenta bloqueada por falta de pago',
        'ADMINISTRATIVE' =>
          'Cuenta bloqueada por un inconveniente administrativo',
        _ => 'Cuenta bloqueada',
      };

  /// Explains why the driver can't connect / take routes (dialog).
  static Future<void> showDialogFor(BuildContext context, Driver driver) {
    return showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        icon: const Icon(Icons.lock_outline, color: AppColors.error, size: 36),
        title: Text(titleFor(driver.accessReason), textAlign: TextAlign.center),
        content: Text(
          driver.accessMessage ?? 'Comunícate con la administración de Ruky.',
          textAlign: TextAlign.center,
        ),
        actions: [
          FilledButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Entendido'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final unpaid = driver.accessReason == 'SUBSCRIPTION_UNPAID';
    final color = unpaid ? AppColors.accentDark : AppColors.error;
    return Container(
      padding: EdgeInsets.all(compact ? 12 : 16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: color.withValues(alpha: 0.5), width: 1.5),
        boxShadow: [
          BoxShadow(
              color: color.withValues(alpha: 0.18),
              blurRadius: 16,
              offset: const Offset(0, 6)),
        ],
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: color.withValues(alpha: 0.12),
              shape: BoxShape.circle,
            ),
            child: Icon(unpaid ? Icons.receipt_long : Icons.lock_outline,
                color: color),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  titleFor(driver.accessReason),
                  style: TextStyle(
                      fontWeight: FontWeight.w800, color: color, fontSize: 15),
                ),
                const SizedBox(height: 4),
                Text(
                  driver.accessMessage ??
                      'Comunícate con la administración de Ruky.',
                  style:
                      const TextStyle(color: AppColors.textStrong, height: 1.3),
                ),
                if (!compact) ...[
                  const SizedBox(height: 6),
                  const Text(
                    'No puedes conectarte ni tomar rutas hasta que se resuelva.',
                    style:
                        TextStyle(color: AppColors.textMuted, fontSize: 12.5),
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Full-screen lock shown in every tab but Perfil while the driver app is
/// disabled: the driver can't connect, take routes nor receive rides.
class AccessBlockedScreen extends StatelessWidget {
  const AccessBlockedScreen({
    required this.driver,
    required this.onRefresh,
    required this.onProfile,
    super.key,
  });

  final Driver driver;
  final VoidCallback onRefresh;
  final VoidCallback onProfile;

  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.of(context).padding.top;
    return ColoredBox(
      color: AppColors.background,
      child: ListView(
        padding: EdgeInsets.zero,
        children: [
          Container(
            padding: EdgeInsets.fromLTRB(24, top + 32, 24, 32),
            decoration: const BoxDecoration(
              gradient: AppColors.dangerGradient,
              borderRadius: BorderRadius.vertical(bottom: Radius.circular(28)),
            ),
            child: const Column(
              children: [
                Icon(Icons.lock, color: Colors.white, size: 56),
                SizedBox(height: 12),
                Text(
                  'Tu aplicación está deshabilitada',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                      color: Colors.white,
                      fontSize: 22,
                      fontWeight: FontWeight.w800),
                ),
                SizedBox(height: 6),
                Text(
                  'Mientras tu cuenta esté bloqueada no puedes conectarte, tomar horarios de ruta ni recibir carreras.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: Colors.white, height: 1.35),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AccessBlockedCard(driver: driver, compact: true),
                if (driver.monthlyFee != null &&
                    driver.accessReason == 'SUBSCRIPTION_UNPAID') ...[
                  const SizedBox(height: 12),
                  Text(
                    'Suscripción mensual: \$${driver.monthlyFee!.toStringAsFixed(2)}'
                    '${driver.subscriptionPaidThrough != null ? ' · último mes pagado: ${driver.subscriptionPaidThrough}' : ''}',
                    textAlign: TextAlign.center,
                    style: const TextStyle(color: AppColors.textMuted),
                  ),
                ],
                const SizedBox(height: 20),
                FilledButton.icon(
                  onPressed: onRefresh,
                  icon: const Icon(Icons.refresh),
                  label: const Text('Ya regularicé mi cuenta, actualizar'),
                  style: FilledButton.styleFrom(minimumSize: const Size(0, 48)),
                ),
                const SizedBox(height: 8),
                OutlinedButton.icon(
                  onPressed: onProfile,
                  icon: const Icon(Icons.person_outline),
                  label: const Text('Ir a mi perfil'),
                  style:
                      OutlinedButton.styleFrom(minimumSize: const Size(0, 48)),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
