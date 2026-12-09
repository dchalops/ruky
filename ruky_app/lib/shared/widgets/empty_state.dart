import 'package:flutter/material.dart';

import '../../app/theme/app_colors.dart';
import '../../app/theme/app_text_styles.dart';

/// Predefined empty state variants.
enum EmptyVariant {
  emptyHistory,
  emptyFavorites,
  emptyNotifications,
  noRoutes,
  noDrivers,
}

class EmptyState extends StatelessWidget {
  const EmptyState({
    required this.message,
    super.key,
    this.title,
    this.icon,
    this.actionLabel,
    this.onAction,
    this.variant,
  });

  /// Create from a predefined variant.
  factory EmptyState.variant(
    EmptyVariant variant, {
    Key? key,
    String? actionLabel,
    VoidCallback? onAction,
  }) {
    switch (variant) {
      case EmptyVariant.emptyHistory:
        return EmptyState(
          key: key,
          title: 'Sin viajes',
          message: 'Aún no has realizado ningún viaje',
          icon: Icons.history,
          actionLabel: actionLabel,
          onAction: onAction,
        );
      case EmptyVariant.emptyFavorites:
        return EmptyState(
          key: key,
          title: 'Sin favoritos',
          message: 'Agrega ubicaciones frecuentes para reservar más rápido',
          icon: Icons.star_border,
          actionLabel: actionLabel,
          onAction: onAction,
        );
      case EmptyVariant.emptyNotifications:
        return EmptyState(
          key: key,
          title: 'Todo al día',
          message: 'No tienes notificaciones pendientes',
          icon: Icons.notifications_none,
          actionLabel: actionLabel,
          onAction: onAction,
        );
      case EmptyVariant.noRoutes:
        return EmptyState(
          key: key,
          title: 'Sin rutas',
          message: 'No se encontraron rutas cerca de ti',
          icon: Icons.route,
          actionLabel: actionLabel,
          onAction: onAction,
        );
      case EmptyVariant.noDrivers:
        return EmptyState(
          key: key,
          title: 'Sin conductores',
          message: 'No hay conductores disponibles en este momento',
          icon: Icons.directions_car_outlined,
          actionLabel: actionLabel,
          onAction: onAction,
        );
    }
  }

  final String message;
  final String? title;
  final IconData? icon;
  final String? actionLabel;
  final VoidCallback? onAction;
  final EmptyVariant? variant;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (icon != null) ...[
              Container(
                width: 120,
                height: 120,
                decoration: const BoxDecoration(
                  shape: BoxShape.circle,
                  gradient: LinearGradient(
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                    colors: [
                      AppColors.primaryContainer,
                      AppColors.secondaryContainer,
                    ],
                  ),
                ),
                child: Icon(icon, size: 56, color: AppColors.primary),
              ),
              const SizedBox(height: 24),
            ],
            if (title != null) ...[
              Text(
                title!,
                style: AppTextStyles.headlineMedium
                    .copyWith(color: AppColors.grey900),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 8),
            ],
            Text(
              message,
              style: AppTextStyles.bodyLarge.copyWith(color: AppColors.grey500),
              textAlign: TextAlign.center,
            ),
            if (actionLabel != null && onAction != null) ...[
              const SizedBox(height: 24),
              OutlinedButton(
                onPressed: onAction,
                child: Text(actionLabel!),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
