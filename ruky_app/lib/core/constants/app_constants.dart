abstract final class AppConstants {
  static const appName = 'Ruky';
  static const currency = 'USD';
  static const countryCode = '+593';
  static const defaultLocale = 'es';

  // Quito center
  static const quitoLat = -0.1807;
  static const quitoLng = -78.4678;
  static const defaultRadiusKm = 15.0;

  // Timing
  static const otpLength = 6;
  static const otpResendSeconds = 60;
  static const splashDuration = Duration(milliseconds: 1500);
  static const debounceDelay = Duration(milliseconds: 300);
  static const wsReconnectBaseDelay = Duration(seconds: 1);
  static const wsReconnectMaxDelay = Duration(seconds: 30);

  // Storage keys
  static const accessTokenKey = 'access_token';
  static const refreshTokenKey = 'refresh_token';
  static const onboardingSeenKey = 'onboarding_seen';
}
