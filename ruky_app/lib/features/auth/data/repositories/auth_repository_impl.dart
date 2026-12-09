import 'dart:typed_data';

import '../../../../core/storage/secure_storage.dart';
import '../../domain/entities/face_challenge.dart';
import '../../domain/entities/user.dart';
import '../../domain/repositories/auth_repository.dart';
import '../datasources/auth_remote_datasource.dart';

class AuthRepositoryImpl implements AuthRepository {
  const AuthRepositoryImpl({
    required AuthRemoteDatasource remoteDatasource,
    required TokenStorage tokenStorage,
  })  : _remote = remoteDatasource,
        _tokenStorage = tokenStorage;

  final AuthRemoteDatasource _remote;
  final TokenStorage _tokenStorage;

  @override
  Future<FaceChallenge> faceChallenge(String phone) async =>
      FaceChallenge.fromJson(phone, await _remote.faceChallenge(phone));

  @override
  Future<User> faceVerify({
    required String phone,
    required String challengeId,
    required Uint8List frontImage,
    required Uint8List turnImage,
    required bool register,
  }) async {
    final data = await _remote.faceVerify(
      phone: phone,
      challengeId: challengeId,
      frontImage: frontImage,
      turnImage: turnImage,
      register: register,
    );
    // auth-service answers in snake_case (access_token / refresh_token).
    await _tokenStorage.saveTokens(
      accessToken: (data['accessToken'] ?? data['access_token']) as String,
      refreshToken: (data['refreshToken'] ?? data['refresh_token']) as String,
    );
    return User.fromJson(data['user'] as Map<String, dynamic>);
  }

  @override
  Future<User> completeProfile({
    required String firstName,
    required String lastName,
    String? email,
  }) async {
    final data = await _remote.completeProfile(
      firstName: firstName,
      lastName: lastName,
      email: email,
    );
    return User.fromJson(data);
  }

  @override
  Future<User> getProfile() async {
    final data = await _remote.getProfile();
    return User.fromJson(data);
  }

  @override
  Future<void> logout() async {
    try {
      await _remote.logout();
    } finally {
      await _tokenStorage.clearTokens();
    }
  }

  @override
  Future<void> registerFcmToken(String token) =>
      _remote.registerFcmToken(token);
}
