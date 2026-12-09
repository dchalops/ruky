import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

import '../../domain/entities/driver.dart';

class AuthDriverRemoteDatasource {
  AuthDriverRemoteDatasource(this._dio);

  final Dio _dio;

  /// Face sign-in, step 1 (replaces the SMS code).
  Future<Map<String, dynamic>> faceChallenge(String phone) async {
    final response = await _dio.post(
      '/api/v1/auth/face/challenge',
      data: {'phone': phone},
    );
    return response.data as Map<String, dynamic>;
  }

  /// Face sign-in, step 2: frontal + turned JPEG frames. `app: DRIVER` gives
  /// a driver session; [register] signs up a new phone or a passenger
  /// account as driver (KYC pending).
  Future<Map<String, dynamic>> faceVerify({
    required String phone,
    required String challengeId,
    required Uint8List frontImage,
    required Uint8List turnImage,
    bool register = false,
  }) async {
    final response = await _dio.post(
      '/api/v1/auth/face/verify',
      data: {
        'phone': phone,
        'challengeId': challengeId,
        'frontImage': base64Encode(frontImage),
        'turnImage': base64Encode(turnImage),
        'register': register,
        'app': 'DRIVER',
      },
      options: Options(
        sendTimeout: const Duration(seconds: 60),
        receiveTimeout: const Duration(seconds: 60),
      ),
    );
    return response.data as Map<String, dynamic>;
  }

  Future<Driver> getProfile() async {
    final response = await _dio.get('/api/v1/drivers/me');
    return Driver.fromJson(response.data as Map<String, dynamic>);
  }

  Future<void> registerFcmToken(String token) async {
    await _dio.post(
      '/api/v1/drivers/me/fcm-token',
      data: {'token': token, 'platform': 'ANDROID'},
    );
  }

  Future<void> logout() async {
    await _dio.post('/api/v1/auth/logout');
  }
}
