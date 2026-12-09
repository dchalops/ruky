import 'package:flutter/material.dart';

import 'app_colors.dart';

class AppTheme {
  AppTheme._();

  static const _radius = 14.0;

  static final light = _build(
    colorScheme: ColorScheme.fromSeed(
      seedColor: AppColors.primary,
      dynamicSchemeVariant: DynamicSchemeVariant.vibrant,
      primary: AppColors.primary,
      onPrimary: AppColors.white,
      primaryContainer: AppColors.primaryContainer,
      onPrimaryContainer: AppColors.primary,
      secondary: AppColors.secondary,
      onSecondary: AppColors.white,
      secondaryContainer: AppColors.secondaryContainer,
      tertiary: AppColors.accentDark,
      onTertiary: AppColors.onAccent,
      tertiaryContainer: AppColors.accentContainer,
      error: AppColors.error,
      surface: AppColors.white,
      onSurface: AppColors.textStrong,
    ),
    scaffold: AppColors.background,
    card: AppColors.white,
    onBackground: AppColors.textStrong,
    outline: AppColors.outline,
    muted: AppColors.textMuted,
  );

  static final dark = _build(
    colorScheme: ColorScheme.fromSeed(
      seedColor: AppColors.primaryMid,
      brightness: Brightness.dark,
      dynamicSchemeVariant: DynamicSchemeVariant.vibrant,
      primary: AppColors.primaryLight,
      onPrimary: AppColors.textStrong,
      secondary: const Color(0xFF4DD0C1),
      tertiary: AppColors.accent,
      surface: AppColors.cardDark,
    ),
    scaffold: AppColors.surfaceDark,
    card: AppColors.cardDark,
    onBackground: AppColors.background,
    outline: const Color(0xFF2A3D30),
    muted: const Color(0xFF9FB3A5),
  );

  static ThemeData _build({
    required ColorScheme colorScheme,
    required Color scaffold,
    required Color card,
    required Color onBackground,
    required Color outline,
    required Color muted,
  }) {
    final primary = colorScheme.primary;
    final rounded = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(_radius),
    );
    const buttonText = TextStyle(
      fontSize: 16,
      fontWeight: FontWeight.w700,
      letterSpacing: 0.2,
    );

    OutlineInputBorder inputBorder(Color color, [double width = 1]) =>
        OutlineInputBorder(
          borderRadius: BorderRadius.circular(_radius),
          borderSide: BorderSide(color: color, width: width),
        );

    return ThemeData(
      useMaterial3: true,
      colorScheme: colorScheme,
      scaffoldBackgroundColor: scaffold,
      appBarTheme: AppBarTheme(
        centerTitle: true,
        elevation: 0,
        scrolledUnderElevation: 3,
        backgroundColor: scaffold,
        foregroundColor: onBackground,
        surfaceTintColor: Colors.transparent,
        shadowColor: primary.withValues(alpha: 0.18),
        iconTheme: IconThemeData(color: primary),
        actionsIconTheme: IconThemeData(color: primary),
        titleTextStyle: TextStyle(
          fontSize: 20,
          fontWeight: FontWeight.w800,
          letterSpacing: -0.2,
          color: onBackground,
        ),
      ),
      cardTheme: CardThemeData(
        elevation: 3,
        color: card,
        surfaceTintColor: Colors.transparent,
        shadowColor: primary.withValues(alpha: 0.16),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: primary,
          foregroundColor: colorScheme.onPrimary,
          elevation: 3,
          shadowColor: primary.withValues(alpha: 0.4),
          minimumSize: const Size(double.infinity, 48),
          shape: rounded,
          textStyle: buttonText,
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: const Size(64, 48),
          shape: rounded,
          textStyle: buttonText,
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          foregroundColor: primary,
          shape: rounded,
          side: BorderSide(color: primary.withValues(alpha: 0.55), width: 1.5),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          foregroundColor: primary,
          textStyle: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
        ),
      ),
      floatingActionButtonTheme: FloatingActionButtonThemeData(
        backgroundColor: primary,
        foregroundColor: colorScheme.onPrimary,
        elevation: 6,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: card,
        prefixIconColor: primary,
        suffixIconColor: muted,
        contentPadding:
            const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: inputBorder(outline),
        enabledBorder: inputBorder(outline),
        focusedBorder: inputBorder(primary, 2),
        errorBorder: inputBorder(colorScheme.error),
        focusedErrorBorder: inputBorder(colorScheme.error, 2),
      ),
      navigationBarTheme: NavigationBarThemeData(
        height: 68,
        elevation: 10,
        backgroundColor: card,
        surfaceTintColor: Colors.transparent,
        shadowColor: primary.withValues(alpha: 0.25),
        indicatorColor: AppColors.primaryBright.withValues(alpha: 0.2),
        indicatorShape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
        ),
        iconTheme: WidgetStateProperty.resolveWith(
          (states) => IconThemeData(
            color: states.contains(WidgetState.selected) ? primary : muted,
          ),
        ),
        labelTextStyle: WidgetStateProperty.resolveWith(
          (states) => TextStyle(
            fontSize: 12,
            fontWeight: states.contains(WidgetState.selected)
                ? FontWeight.w700
                : FontWeight.w500,
            color: states.contains(WidgetState.selected) ? primary : muted,
          ),
        ),
      ),
      segmentedButtonTheme: SegmentedButtonThemeData(
        style: ButtonStyle(
          backgroundColor: WidgetStateProperty.resolveWith(
            (states) => states.contains(WidgetState.selected) ? primary : card,
          ),
          foregroundColor: WidgetStateProperty.resolveWith(
            (states) => states.contains(WidgetState.selected)
                ? colorScheme.onPrimary
                : primary,
          ),
          iconColor: WidgetStateProperty.resolveWith(
            (states) => states.contains(WidgetState.selected)
                ? colorScheme.onPrimary
                : primary,
          ),
          side: WidgetStatePropertyAll(
            BorderSide(color: primary.withValues(alpha: 0.4)),
          ),
        ),
      ),
      chipTheme: ChipThemeData(
        backgroundColor: primary.withValues(alpha: 0.08),
        selectedColor: primary.withValues(alpha: 0.2),
        side: BorderSide.none,
        shape: const StadiumBorder(),
        labelStyle: TextStyle(fontWeight: FontWeight.w600, color: primary),
      ),
      switchTheme: SwitchThemeData(
        thumbColor: WidgetStateProperty.resolveWith(
          (states) =>
              states.contains(WidgetState.selected) ? AppColors.white : null,
        ),
        trackColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.selected)
              ? AppColors.primaryBright
              : null,
        ),
      ),
      listTileTheme: ListTileThemeData(iconColor: primary),
      dividerTheme: DividerThemeData(color: outline, thickness: 1),
      progressIndicatorTheme: ProgressIndicatorThemeData(color: primary),
      snackBarTheme: SnackBarThemeData(
        behavior: SnackBarBehavior.floating,
        backgroundColor: AppColors.textStrong,
        actionTextColor: AppColors.accent,
        contentTextStyle: const TextStyle(fontSize: 14, color: AppColors.white),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      ),
      dialogTheme: DialogThemeData(
        backgroundColor: card,
        surfaceTintColor: Colors.transparent,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24)),
      ),
      bottomSheetTheme: BottomSheetThemeData(
        backgroundColor: card,
        surfaceTintColor: Colors.transparent,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
      ),
    );
  }
}
