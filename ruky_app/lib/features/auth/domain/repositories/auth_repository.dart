import 'dart:typed_data';

import '../entities/face_challenge.dart';
import '../entities/user.dart';

abstract class AuthRepository {
  Future<FaceChallenge> faceChallenge(String phone);
  Future<User> faceVerify({
    required String phone,
    required String challengeId,
    required Uint8List frontImage,
    required Uint8List turnImage,
    required bool register,
  });
  Future<User> completeProfile({
    required String firstName,
    required String lastName,
    String? email,
  });
  Future<User> getProfile();
  Future<void> logout();
  Future<void> registerFcmToken(String token);
}
