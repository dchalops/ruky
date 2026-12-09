import 'package:flutter/material.dart';

import '../../app/theme/app_colors.dart';

/// Cabecera con degradado de marca, esquinas inferiores redondeadas y
/// burbujas decorativas. Respeta el área segura superior.
class GradientHeader extends StatelessWidget {
  const GradientHeader({
    required this.child,
    super.key,
    this.gradient = AppColors.heroGradient,
    this.padding = const EdgeInsets.fromLTRB(20, 12, 20, 24),
    this.bottomRadius = 28,
  });

  final Widget child;
  final Gradient gradient;
  final EdgeInsetsGeometry padding;
  final double bottomRadius;

  @override
  Widget build(BuildContext context) {
    return ClipRRect(
      borderRadius: BorderRadius.vertical(
        bottom: Radius.circular(bottomRadius),
      ),
      child: DecoratedBox(
        decoration: BoxDecoration(gradient: gradient),
        child: Stack(
          children: [
            const Positioned(
              top: -40,
              right: -30,
              child: DecorativeBubble(size: 160),
            ),
            const Positioned(
              bottom: -50,
              left: -20,
              child: DecorativeBubble(size: 120, opacity: 0.08),
            ),
            SafeArea(
              bottom: false,
              child: Padding(padding: padding, child: child),
            ),
          ],
        ),
      ),
    );
  }
}

/// Círculo blanco translúcido usado como decoración sobre degradados.
class DecorativeBubble extends StatelessWidget {
  const DecorativeBubble({
    required this.size,
    super.key,
    this.opacity = 0.12,
  });

  final double size;
  final double opacity;

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: AppColors.white.withValues(alpha: opacity),
        ),
      ),
    );
  }
}

/// Ícono dentro de un "chip" redondeado con fondo tintado del mismo color.
class IconChip extends StatelessWidget {
  const IconChip({
    required this.icon,
    super.key,
    this.color = AppColors.primary,
    this.size = 44,
    this.iconSize = 22,
  });

  final IconData icon;
  final Color color;
  final double size;
  final double iconSize;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.14),
        borderRadius: BorderRadius.circular(size * 0.32),
      ),
      child: Icon(icon, color: color, size: iconSize),
    );
  }
}
