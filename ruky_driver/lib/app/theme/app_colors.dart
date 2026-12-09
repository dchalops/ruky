import 'package:flutter/material.dart';

/// Paleta del conductor: familia verde de marca (#1B5E20) con un turquesa
/// complementario y acentos cálidos (ámbar/naranja) para destacar ganancias.
/// Los neutros tienen un tinte verdoso para que las superficies no se vean
/// grises/planas.
abstract final class AppColors {
  // Brand
  static const primary = Color(0xFF1B5E20);
  static const primaryMid = Color(0xFF2E7D32);
  static const primaryBright = Color(0xFF43A047);
  static const primaryLight = Color(0xFF81C784);
  static const primaryContainer = Color(0xFFD7F2DA);
  static const secondary = Color(0xFF00897B);
  static const secondaryContainer = Color(0xFFD2F3EE);
  static const accent = Color(0xFFFFB300);
  static const accentDark = Color(0xFFFF8F00);
  static const accentContainer = Color(0xFFFFF1D1);
  static const onAccent = Color(0xFF3B2300);
  static const sky = Color(0xFF1E88E5);
  static const skyContainer = Color(0xFFDDEBFF);

  // Semantic
  static const online = Color(0xFF15803D);
  static const offline = Color(0xFF475569);
  static const success = Color(0xFF15803D);
  static const error = Color(0xFFD93648);
  static const warning = Color(0xFFF59E0B);
  static const info = Color(0xFF1E88E5);

  // Neutrals (tinte verdoso)
  static const white = Color(0xFFFFFFFF);
  static const background = Color(0xFFF3F8F4);
  static const surfaceVariant = Color(0xFFE6F0E8);
  static const outline = Color(0xFFD5E2D8);
  static const textMuted = Color(0xFF5B6B60);
  static const textStrong = Color(0xFF14261A);

  // Surfaces (dark)
  static const surfaceDark = Color(0xFF0C1610);
  static const cardDark = Color(0xFF16241B);

  // Gradients
  /// Gradiente para botones primarios (contraste AA con texto blanco).
  static const primaryGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFF1B5E20), Color(0xFF2E7D32)],
  );

  /// Gradiente para pantallas hero y cabeceras (splash, login).
  static const heroGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFF0F3D14), Color(0xFF1B5E20), Color(0xFF00897B)],
    stops: [0, 0.5, 1],
  );

  /// Gradiente del estado "en línea".
  static const onlineGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFF15803D), Color(0xFF16A34A)],
  );

  /// Gradiente cálido para ganancias/propinas.
  static const warmGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFFFFC233), Color(0xFFFF9F1C)],
  );

  /// Gradiente turquesa para viajes.
  static const tealGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFF00796B), Color(0xFF00897B)],
  );

  /// Gradiente rojo para acciones destructivas.
  static const dangerGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFFC62839), Color(0xFFE5484D)],
  );

  /// Sombra suave coloreada para tarjetas y botones.
  static List<BoxShadow> softShadow([Color color = primary]) => [
        BoxShadow(
          color: color.withValues(alpha: 0.18),
          blurRadius: 18,
          offset: const Offset(0, 8),
        ),
      ];
}
