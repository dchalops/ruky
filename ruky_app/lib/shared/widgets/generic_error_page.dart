import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../app/theme/app_colors.dart';
import '../../app/theme/app_text_styles.dart';

class GenericErrorPage extends StatelessWidget {
  const GenericErrorPage({
    super.key,
    this.errorCode,
    this.message,
    this.onRetry,
  });

  final String? errorCode;
  final String? message;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(32),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(
                  Icons.warning_amber_rounded,
                  size: 80,
                  color: AppColors.warning,
                ),
                const SizedBox(height: 24),
                Text(
                  'Algo salio mal',
                  style: AppTextStyles.headlineMedium,
                ),
                const SizedBox(height: 8),
                Text(
                  message ?? 'Ha ocurrido un error inesperado. Intenta de nuevo.',
                  style: AppTextStyles.bodyLarge
                      .copyWith(color: AppColors.grey500),
                  textAlign: TextAlign.center,
                ),
                if (errorCode != null) ...[
                  const SizedBox(height: 8),
                  Text(
                    'Código: $errorCode',
                    style: AppTextStyles.bodySmall
                        .copyWith(color: AppColors.grey300),
                  ),
                ],
                const SizedBox(height: 32),
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    OutlinedButton(
                      onPressed: () {
                        if (context.canPop()) {
                          context.pop();
                        } else {
                          context.go('/home');
                        }
                      },
                      child: const Text('Volver'),
                    ),
                    if (onRetry != null) ...[
                      const SizedBox(width: 12),
                      ElevatedButton.icon(
                        onPressed: onRetry,
                        icon: const Icon(Icons.refresh),
                        label: const Text('Reintentar'),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
