import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/theme/app_colors.dart';
import '../../app/theme/app_text_styles.dart';
import '../providers/connectivity_provider.dart';

class NoConnectionWrapper extends ConsumerWidget {
  const NoConnectionWrapper({required this.child, super.key});

  final Widget child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final connectivity = ref.watch(connectivityProvider);

    return Stack(
      children: [
        child,
        if (connectivity == ConnectivityState.offline)
          Positioned.fill(
            child: ColoredBox(
              color: AppColors.white.withValues(alpha: 0.95),
              child: SafeArea(
                child: Center(
                  child: Padding(
                    padding: const EdgeInsets.all(32),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        const Icon(
                          Icons.wifi_off,
                          size: 80,
                          color: AppColors.grey300,
                        ),
                        const SizedBox(height: 24),
                        Text(
                          'Sin conexion',
                          style: AppTextStyles.headlineMedium,
                        ),
                        const SizedBox(height: 8),
                        Text(
                          'Verifica tu conexion a internet e intenta de nuevo.',
                          style: AppTextStyles.bodyLarge
                              .copyWith(color: AppColors.grey500),
                          textAlign: TextAlign.center,
                        ),
                        const SizedBox(height: 32),
                        ElevatedButton.icon(
                          onPressed: () {
                            // Connectivity will auto-detect recovery
                          },
                          icon: const Icon(Icons.refresh),
                          label: const Text('Reintentar'),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}
