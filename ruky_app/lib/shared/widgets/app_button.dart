import 'package:flutter/material.dart';

import '../../app/theme/app_colors.dart';

enum AppButtonVariant { primary, secondary, text }

class AppButton extends StatelessWidget {
  const AppButton({
    required this.label,
    super.key,
    this.onPressed,
    this.variant = AppButtonVariant.primary,
    this.isLoading = false,
    this.icon,
    this.width,
  });

  final String label;
  final VoidCallback? onPressed;
  final AppButtonVariant variant;
  final bool isLoading;
  final IconData? icon;
  final double? width;

  static const _radius = 14.0;

  @override
  Widget build(BuildContext context) {
    final isPrimary = variant == AppButtonVariant.primary;

    final child = isLoading
        ? SizedBox(
            height: 20,
            width: 20,
            child: CircularProgressIndicator(
              strokeWidth: 2,
              color: isPrimary ? AppColors.white : null,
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

    Widget button;
    switch (variant) {
      case AppButtonVariant.primary:
        button = _GradientButton(
          onPressed: effectiveOnPressed,
          isLoading: isLoading,
          child: child,
        );
      case AppButtonVariant.secondary:
        button = OutlinedButton(
          onPressed: effectiveOnPressed,
          child: child,
        );
      case AppButtonVariant.text:
        button = TextButton(
          onPressed: effectiveOnPressed,
          child: child,
        );
    }

    if (width != null) {
      return SizedBox(width: width, child: button);
    }
    return button;
  }
}

/// Botón principal con relleno degradado de marca y sombra coloreada suave.
class _GradientButton extends StatelessWidget {
  const _GradientButton({
    required this.onPressed,
    required this.isLoading,
    required this.child,
  });

  final VoidCallback? onPressed;
  final bool isLoading;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final enabled = onPressed != null;
    // While loading keep the brand gradient so the spinner stays visible.
    final showGradient = enabled || isLoading;

    return AnimatedOpacity(
      duration: const Duration(milliseconds: 200),
      opacity: isLoading ? 0.85 : 1,
      child: DecoratedBox(
        decoration: BoxDecoration(
          gradient: showGradient ? AppColors.primaryGradient : null,
          color: showGradient ? null : AppColors.grey200,
          borderRadius: BorderRadius.circular(AppButton._radius),
          boxShadow: enabled ? AppColors.softShadow() : null,
        ),
        child: ElevatedButton(
          onPressed: onPressed,
          style: ElevatedButton.styleFrom(
            backgroundColor: Colors.transparent,
            disabledBackgroundColor: Colors.transparent,
            foregroundColor: AppColors.white,
            disabledForegroundColor:
                isLoading ? AppColors.white : AppColors.grey500,
            shadowColor: Colors.transparent,
            elevation: 0,
          ),
          child: child,
        ),
      ),
    );
  }
}
