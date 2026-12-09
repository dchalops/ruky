import 'dart:typed_data';

import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../data/datasources/auth_remote_datasource.dart';
import '../../data/repositories/auth_repository_impl.dart';
import '../../domain/entities/face_challenge.dart';
import '../../domain/entities/user.dart';
import '../../domain/repositories/auth_repository.dart';

final authRemoteDatasourceProvider = Provider<AuthRemoteDatasource>((ref) {
  return AuthRemoteDatasource(ref.watch(dioProvider));
});

final authRepositoryProvider = Provider<AuthRepository>((ref) {
  return AuthRepositoryImpl(
    remoteDatasource: ref.watch(authRemoteDatasourceProvider),
    tokenStorage: ref.watch(tokenStorageProvider),
  );
});

// ── Auth state ──

sealed class AuthState {
  const AuthState();
}

class AuthInitial extends AuthState {
  const AuthInitial();
}

class AuthLoading extends AuthState {
  const AuthLoading();
}

/// The face challenge is ready: open the camera.
class FaceChallengeReady extends AuthState {
  const FaceChallengeReady(this.challenge);
  final FaceChallenge challenge;
}

class AuthAuthenticated extends AuthState {
  const AuthAuthenticated(this.user);
  final User user;
}

class AuthError extends AuthState {
  const AuthError(this.message);
  final String message;
}

// ── Face sign-in (replaces the SMS code) ──

/// User-facing message of an auth error (RFC 7807 `detail` when present).
String authErrorMessage(Object e) {
  if (e is DioException) {
    final body = e.response?.data;
    if (body is Map && body['detail'] is String) return body['detail'] as String;
    if (e.error != null) return e.error.toString();
  }
  return e.toString();
}

/// Step 1 (phone page): asks auth-service for a face challenge.
final faceChallengeProvider =
    StateNotifierProvider.autoDispose<FaceChallengeNotifier, AuthState>((ref) {
  return FaceChallengeNotifier(ref.watch(authRepositoryProvider));
});

class FaceChallengeNotifier extends StateNotifier<AuthState> {
  FaceChallengeNotifier(this._repository) : super(const AuthInitial());

  final AuthRepository _repository;

  Future<void> start(String phone) async {
    state = const AuthLoading();
    try {
      state = FaceChallengeReady(await _repository.faceChallenge(phone));
    } on Exception catch (e) {
      state = AuthError(authErrorMessage(e));
    }
  }
}

/// Step 2 (camera page): sends the two frames and signs in.
final faceVerifyProvider =
    StateNotifierProvider.autoDispose<FaceVerifyNotifier, AuthState>((ref) {
  return FaceVerifyNotifier(ref.watch(authRepositoryProvider));
});

class FaceVerifyNotifier extends StateNotifier<AuthState> {
  FaceVerifyNotifier(this._repository) : super(const AuthInitial());

  final AuthRepository _repository;

  /// [challengeId] is single use: pass null on retries to get a fresh one.
  Future<void> verify({
    required String phone,
    required String? challengeId,
    required bool register,
    required Uint8List frontImage,
    required Uint8List turnImage,
  }) async {
    state = const AuthLoading();
    try {
      final id =
          challengeId ?? (await _repository.faceChallenge(phone)).challengeId;
      final user = await _repository.faceVerify(
        phone: phone,
        challengeId: id,
        frontImage: frontImage,
        turnImage: turnImage,
        register: register,
      );
      state = AuthAuthenticated(user);
    } on Exception catch (e) {
      state = AuthError(authErrorMessage(e));
    }
  }
}

// ── Profile completion ──

final profileProvider =
    StateNotifierProvider<ProfileNotifier, AuthState>((ref) {
  return ProfileNotifier(ref.watch(authRepositoryProvider));
});

class ProfileNotifier extends StateNotifier<AuthState> {
  ProfileNotifier(this._repository) : super(const AuthInitial());

  final AuthRepository _repository;

  Future<void> completeProfile({
    required String firstName,
    required String lastName,
    String? email,
  }) async {
    state = const AuthLoading();
    try {
      final user = await _repository.completeProfile(
        firstName: firstName,
        lastName: lastName,
        email: email,
      );
      state = AuthAuthenticated(user);
    } on Exception catch (e) {
      state = AuthError(e.toString());
    }
  }
}
