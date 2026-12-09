import 'package:flutter/material.dart';

import '../../app/theme/app_colors.dart';

enum AppButtonVariant { primary, secondary, text, danger }

class AppButton extends StatelessWidget {
  const AppButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.variant = AppButtonVariant.primary,
    this.isLoading = false,
    this.icon,
  });

  final String label;
  final VoidCallback? onPressed;
  final AppButtonVariant variant;
  final bool isLoading;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final filled = variant == AppButtonVariant.primary ||
        variant == AppButtonVariant.danger;

    final child = isLoading
        ? SizedBox(
            height: 20,
            width: 20,
            child: CircularProgressIndicator(
              strokeWidth: 2,
              color: filled ? AppColors.white : null,
            ),
          )
        : icon != null
            ? Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(icon, size: 20),
                  const SizedBox(width: 8),
                  Text(label),
                ],
              )
            : Text(label);

    final effectiveOnPressed = isLoading ? null : onPressed;

    return switch (variant) {
      AppButtonVariant.primary => _GradientButton(
          gradient: AppColors.primaryGradient,
          shadowColor: AppColors.primary,
          onPressed: effectiveOnPressed,
          isLoading: isLoading,
          child: child,
        ),
      AppButtonVariant.secondary => OutlinedButton(
          onPressed: effectiveOnPressed,
          child: child,
        ),
      AppButtonVariant.text => TextButton(
          onPressed: effectiveOnPressed,
          child: child,
        ),
      AppButtonVariant.danger => _GradientButton(
          gradient: AppColors.dangerGradient,
          shadowColor: AppColors.error,
          onPressed: effectiveOnPressed,
          isLoading: isLoading,
          child: child,
        ),
    };
  }
}

/// Botón relleno con degradado y sombra coloreada suave.
class _GradientButton extends StatelessWidget {
  const _GradientButton({
    required this.gradient,
    required this.shadowColor,
    required this.onPressed,
    required this.isLoading,
    required this.child,
  });

  final Gradient gradient;
  final Color shadowColor;
  final VoidCallback? onPressed;
  final bool isLoading;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final enabled = onPressed != null;
    final showGradient = enabled || isLoading;

    return AnimatedOpacity(
      duration: const Duration(milliseconds: 200),
      opacity: isLoading ? 0.85 : 1,
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: showGradient ? gradient : null,
          color: showGradient ? null : AppColors.surfaceVariant,
          borderRadius: BorderRadius.circular(14),
          boxShadow: enabled ? AppColors.softShadow(shadowColor) : null,
        ),
        child: ElevatedButton(
          onPressed: onPressed,
          style: ElevatedButton.styleFrom(
            backgroundColor: Colors.transparent,
            disabledBackgroundColor: Colors.transparent,
            foregroundColor: AppColors.white,
            disabledForegroundColor:
                isLoading ? AppColors.white : AppColors.textMuted,
            shadowColor: Colors.transparent,
            elevation: 0,
          ),
          child: child,
        ),
      ),
    );
  }
}
