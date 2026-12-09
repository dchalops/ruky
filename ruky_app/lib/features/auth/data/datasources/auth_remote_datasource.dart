import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

class AuthRemoteDatasource {
  const AuthRemoteDatasource(this._dio);

  final Dio _dio;

  /// Face sign-in, step 1 (replaces the SMS code): single-use challenge and
  /// whether the phone already has an account / an enrolled face.
  Future<Map<String, dynamic>> faceChallenge(String phone) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/auth/face/challenge',
      data: {'phone': phone},
    );
    return response.data!;
  }

  /// Face sign-in, step 2: frontal + turned JPEG frames. `register: true`
  /// creates the passenger account when the phone is new.
  Future<Map<String, dynamic>> faceVerify({
    required String phone,
    required String challengeId,
    required Uint8List frontImage,
    required Uint8List turnImage,
    required bool register,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/auth/face/verify',
      data: {
        'phone': phone,
        'challengeId': challengeId,
        'frontImage': base64Encode(frontImage),
        'turnImage': base64Encode(turnImage),
        'register': register,
        'app': 'PASSENGER', // CLIENT session even for driver accounts
      },
      options: Options(
        sendTimeout: const Duration(seconds: 60),
        receiveTimeout: const Duration(seconds: 60),
      ),
    );
    return response.data!;
  }

  Future<Map<String, dynamic>> completeProfile({
    required String firstName,
    required String lastName,
    String? email,
  }) async {
    final response = await _dio.patch<Map<String, dynamic>>(
      '/api/v1/users/me',
      data: {
        'firstName': firstName,
        'lastName': lastName,
        if (email != null) 'email': email,
      },
    );
    return response.data!;
  }

  Future<Map<String, dynamic>> getProfile() async {
    final response = await _dio.get<Map<String, dynamic>>('/api/v1/users/me');
    return response.data!;
  }

  Future<void> registerFcmToken(String token) async {
    await _dio.post<void>(
      '/api/v1/users/me/fcm-token',
      data: {'token': token},
    );
  }

  Future<void> logout() async {
    await _dio.post<void>('/api/v1/auth/logout');
  }
}
