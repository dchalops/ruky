import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../shared/widgets/empty_state.dart';
import '../../../../shared/widgets/error_state.dart';
import '../../domain/entities/payment_method.dart';
import '../providers/payment_provider.dart';

class PaymentMethodsPage extends ConsumerStatefulWidget {
  const PaymentMethodsPage({super.key});

  @override
  ConsumerState<PaymentMethodsPage> createState() => _PaymentMethodsPageState();
}

class _PaymentMethodsPageState extends ConsumerState<PaymentMethodsPage> {
  late final AppLifecycleListener _lifecycle;

  /// True while the user is adding a card in the browser (Stripe Checkout).
  bool _awaitingCardSetup = false;

  @override
  void initState() {
    super.initState();
    // Reload the list when the user comes back from the Stripe page.
    _lifecycle = AppLifecycleListener(onResume: () {
      if (_awaitingCardSetup) {
        _awaitingCardSetup = false;
        ref.invalidate(paymentMethodsProvider);
      }
    });
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final methodsAsync = ref.watch(paymentMethodsProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('Metodos de pago')),
      floatingActionButton: FloatingActionButton(
        onPressed: _addCard,
        child: const Icon(Icons.add),
      ),
      body: methodsAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorState(
          message: paymentErrorMessage(e),
          onRetry: () => ref.invalidate(paymentMethodsProvider),
        ),
        data: (all) {
          // Cash is listed by payment-service too; it is shown as the fixed
          // tile below, so only cards are listed here.
          final methods = all
              .where((m) => !m.isCash && m.type.toUpperCase() != 'TRANSFER')
              .toList();
          return RefreshIndicator(
            onRefresh: () => ref.refresh(paymentMethodsProvider.future),
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(16),
              children: [
                // Cash is always available
                const Card(
                  child: ListTile(
                    leading: Icon(Icons.money, color: AppColors.success),
                    title: Text('Efectivo'),
                    subtitle: Text('Solo carreras privadas. Las rutas '
                        'compartidas se pagan al reservar.'),
                    trailing:
                        Icon(Icons.check_circle, color: AppColors.success),
                  ),
                ),
                if (methods.isEmpty) ...[
                  const SizedBox(height: 24),
                  const EmptyState(
                    message: 'Agrega una tarjeta para pagar sin efectivo',
                    icon: Icons.credit_card,
                  ),
                ] else ...[
                  const SizedBox(height: 8),
                  ...methods.map((m) => _CardTile(
                        method: m,
                        onSetDefault: () => _run(
                          () => ref
                              .read(paymentRemoteDatasourceProvider)
                              .setDefaultPaymentMethod(m.id),
                        ),
                        onDelete: () => _confirmDelete(m.id),
                      )),
                ],
              ],
            ),
          );
        },
      ),
    );
  }

  Future<void> _addCard() async {
    try {
      final url =
          await ref.read(paymentRemoteDatasourceProvider).getAddCardUrl();
      _awaitingCardSetup = true;
      final opened =
          await launchUrl(Uri.parse(url), mode: LaunchMode.inAppBrowserView);
      if (!opened) {
        _awaitingCardSetup = false;
        _showError('No se pudo abrir la pagina de pago');
      }
    } on Exception catch (e) {
      _awaitingCardSetup = false;
      _showError(paymentErrorMessage(e));
    }
  }

  /// Runs a mutation, then refreshes the list (or shows the server error).
  Future<void> _run(Future<void> Function() action) async {
    try {
      await action();
    } on Exception catch (e) {
      _showError(paymentErrorMessage(e));
    }
    ref.invalidate(paymentMethodsProvider);
  }

  void _showError(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(message)),
    );
  }

  void _confirmDelete(String id) {
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Eliminar tarjeta?'),
        actions: [
          TextButton(
              onPressed: () => Navigator.pop(ctx), child: const Text('No')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: AppColors.error),
            onPressed: () {
              Navigator.pop(ctx);
              _run(() => ref
                  .read(paymentRemoteDatasourceProvider)
                  .deletePaymentMethod(id));
            },
            child: const Text('Eliminar'),
          ),
        ],
      ),
    );
  }
}

/// Human readable message from a payment-service error (RFC 7807 `detail`).
String paymentErrorMessage(Object error) {
  if (error is DioException) {
    final data = error.response?.data;
    if (data is Map && data['detail'] is String) {
      return data['detail'] as String;
    }
    if (error.response?.statusCode == 503) {
      return 'Los pagos con tarjeta no estan disponibles en este momento';
    }
    return 'No se pudo conectar con el servidor de pagos';
  }
  return 'Ocurrio un error inesperado';
}

class _CardTile extends StatelessWidget {
  const _CardTile({
    required this.method,
    required this.onSetDefault,
    required this.onDelete,
  });

  final PaymentMethod method;
  final VoidCallback onSetDefault;
  final VoidCallback onDelete;

  @override
  Widget build(BuildContext context) {
    final expiry = method.displayExpiry;
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        leading: const Icon(Icons.credit_card, color: AppColors.primary),
        title: Text('${method.brand.toUpperCase()} ****${method.last4}'),
        subtitle: expiry.isEmpty
            ? null
            : Text('Expira $expiry', style: AppTextStyles.bodySmall),
        trailing: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (method.isDefault)
              const Chip(
                label: Text('Predeterminada'),
                padding: EdgeInsets.zero,
                materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
              )
            else
              TextButton(
                onPressed: onSetDefault,
                child: const Text('Usar'),
              ),
            IconButton(
              icon: const Icon(Icons.delete_outline, color: AppColors.error),
              onPressed: onDelete,
            ),
          ],
        ),
      ),
    );
  }
}
