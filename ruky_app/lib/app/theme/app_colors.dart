import 'package:flutter/material.dart';

/// Paleta del pasajero: familia azul de marca + acentos cálidos (ámbar/coral)
/// y un turquesa complementario. Los neutros tienen un tinte azulado para que
/// las superficies no se vean grises/planas.
abstract final class AppColors {
  // Brand
  static const primary = Color(0xFF1A73E8);
  static const primaryDark = Color(0xFF0B4FB3);
  static const primaryLight = Color(0xFF5E9DFF);
  static const primaryContainer = Color(0xFFDCE8FF);
  static const secondary = Color(0xFF00A7B5);
  static const secondaryContainer = Color(0xFFD5F5F7);
  static const accent = Color(0xFFFFB300);
  static const accentContainer = Color(0xFFFFF3D6);
  static const coral = Color(0xFFFF6B4A);
  static const coralContainer = Color(0xFFFFE6DF);
  static const violet = Color(0xFF7C5CFF);
  static const violetContainer = Color(0xFFEDE7FF);

  /// Color de texto para precios (naranja profundo, contraste AA sobre blanco
  /// y sobre [accentContainer]).
  static const price = Color(0xFFC2410C);

  // Semantic
  static const success = Color(0xFF1E9E5A);
  static const successContainer = Color(0xFFDDF6E8);
  static const error = Color(0xFFE5394F);
  static const errorContainer = Color(0xFFFFE3E6);
  static const warning = Color(0xFFF59E0B);
  static const warningContainer = Color(0xFFFFF1D6);
  static const info = Color(0xFF2F80ED);
  static const infoContainer = Color(0xFFE0ECFF);

  // Neutrals (tinte azulado frío)
  static const white = Color(0xFFFFFFFF);
  static const black = Color(0xFF151B2B);
  static const grey50 = Color(0xFFF4F7FE);
  static const grey100 = Color(0xFFEDF1F9);
  static const grey200 = Color(0xFFE1E7F2);
  static const grey300 = Color(0xFFD0D8E6);
  static const grey500 = Color(0xFF7E89A0);
  static const grey700 = Color(0xFF4B5672);
  static const grey900 = Color(0xFF1A2236);

  /// Fondo de las pantallas (blanco con tinte azul).
  static const background = grey50;

  // Surfaces (dark)
  static const surfaceDark = Color(0xFF0E1322);
  static const cardDark = Color(0xFF1A2135);

  // Gradients
  /// Gradiente de botones primarios (mantiene contraste AA con texto blanco).
  static const primaryGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFF0B5ED7), Color(0xFF1A73E8), Color(0xFF3B6FF0)],
  );

  /// Gradiente para cabeceras y pantallas hero (splash, login, inicio).
  static const heroGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFF0B4FB3), Color(0xFF1A73E8), Color(0xFF0FA3C8)],
    stops: [0, 0.55, 1],
  );

  /// Gradiente cálido para destacar (promos, precios, insignias).
  static const warmGradient = LinearGradient(
    begin: Alignment.topLeft,
    end: Alignment.bottomRight,
    colors: [Color(0xFFFFB300), Color(0xFFFF6B4A)],
  );

  /// Colores rotativos para insignias de rutas e íconos de categorías.
  static const routePalette = <Color>[
    primary,
    secondary,
    violet,
    coral,
    Color(0xFF16A34A),
    Color(0xFFDB2777),
  ];

  /// Color de la paleta de rutas para un índice dado.
  static Color routeColor(int index) =>
      routePalette[index.abs() % routePalette.length];

  /// Sombra suave coloreada para tarjetas y botones.
  static List<BoxShadow> softShadow([Color color = primary]) => [
        BoxShadow(
          color: color.withValues(alpha: 0.16),
          blurRadius: 18,
          offset: const Offset(0, 8),
        ),
      ];
}
