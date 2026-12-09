import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../../../core/network/api_exceptions.dart';
import '../../../../shared/services/push_registration.dart';
import '../../domain/entities/face_challenge.dart';
import '../../domain/entities/driver.dart';

// Auth state
sealed class AuthDriverState {
  const AuthDriverState();
}

class AuthDriverInitial extends AuthDriverState {
  const AuthDriverInitial();
}

class AuthDriverLoading extends AuthDriverState {
  const AuthDriverLoading();
}

/// The face challenge is ready: open the camera.
class FaceChallengeReady extends AuthDriverState {
  const FaceChallengeReady(this.challenge);
  final FaceChallenge challenge;
}

/// The phone is not a driver yet (new or passenger account): offer to sign
/// up as driver before opening the camera.
class FaceRegistrationOffer extends AuthDriverState {
  const FaceRegistrationOffer(this.challenge);
  final FaceChallenge challenge;
}

class AuthDriverAuthenticated extends AuthDriverState {
  const AuthDriverAuthenticated(this.driver);
  final Driver driver;
}

class AuthDriverNotApproved extends AuthDriverState {
  const AuthDriverNotApproved(this.driver);
  final Driver driver;
}

class AuthDriverError extends AuthDriverState {
  const AuthDriverError(this.message);
  final String message;
}

// Current driver provider
final currentDriverProvider = FutureProvider.autoDispose<Driver>((ref) async {
  final datasource = ref.watch(authDriverDatasourceProvider);
  return datasource.getProfile();
});

// Face sign-in, step 1 (phone page)
final faceChallengeProvider =
    StateNotifierProvider.autoDispose<FaceChallengeNotifier, AuthDriverState>(
        (ref) {
  return FaceChallengeNotifier(ref);
});

class FaceChallengeNotifier extends StateNotifier<AuthDriverState> {
  FaceChallengeNotifier(this._ref) : super(const AuthDriverInitial());

  final Ref _ref;

  Future<void> start(String phone) async {
    state = const AuthDriverLoading();
    try {
      final datasource = _ref.read(authDriverDatasourceProvider);
      final challenge =
          FaceChallenge.fromJson(phone, await datasource.faceChallenge(phone));
      state = challenge.isDriver
          ? FaceChallengeReady(challenge)
          : FaceRegistrationOffer(challenge);
    } on Exception catch (e) {
      state = AuthDriverError(apiErrorMessage(e));
    }
  }
}

// Face sign-in, step 2 (camera page)
final faceVerifyProvider =
    StateNotifierProvider.autoDispose<FaceVerifyNotifier, AuthDriverState>(
        (ref) {
  return FaceVerifyNotifier(ref);
});

class FaceVerifyNotifier extends StateNotifier<AuthDriverState> {
  FaceVerifyNotifier(this._ref) : super(const AuthDriverInitial());

  final Ref _ref;

  /// [challengeId] is single use: pass null on retries to get a fresh one.
  Future<void> verify({
    required String phone,
    required String? challengeId,
    required Uint8List frontImage,
    required Uint8List turnImage,
    bool register = false,
  }) async {
    state = const AuthDriverLoading();
    try {
      final datasource = _ref.read(authDriverDatasourceProvider);
      final id = challengeId ??
          ((await datasource.faceChallenge(phone))['challenge_id'] as String);
      final result = await datasource.faceVerify(
        phone: phone,
        challengeId: id,
        frontImage: frontImage,
        turnImage: turnImage,
        register: register,
      );

      // Save tokens (auth-service answers in snake_case)
      final tokenStorage = _ref.read(tokenStorageProvider);
      await tokenStorage.saveTokens(
        accessToken:
            (result['accessToken'] ?? result['access_token']) as String,
        refreshToken:
            (result['refreshToken'] ?? result['refresh_token']) as String,
      );

      // Check role
      final role = result['user']?['role'] as String?;
      if (role != 'DRIVER') {
        await tokenStorage.clearTokens();
        state = const AuthDriverError(
          'Esta cuenta aún no es de conductor. Vuelve a ingresar tu número y elige «Registrarme como conductor».',
        );
        return;
      }

      // Get full profile
      final driver = await datasource.getProfile();

      if (!driver.isApproved) {
        state = AuthDriverNotApproved(driver);
      } else {
        state = AuthDriverAuthenticated(driver);
      }
    } on Exception catch (e) {
      state = AuthDriverError(apiErrorMessage(e));
    }
  }
}

// Logout
final logoutProvider = FutureProvider.autoDispose<void>((ref) async {
  final datasource = ref.read(authDriverDatasourceProvider);
  final tokenStorage = ref.read(tokenStorageProvider);
  await unregisterPushToken(ref.read(dioProvider), ref.invalidate);
  try {
    await datasource.logout();
  } finally {
    await tokenStorage.clearTokens();
  }
});
