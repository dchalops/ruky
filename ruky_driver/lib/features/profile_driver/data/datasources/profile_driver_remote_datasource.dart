import 'package:dio/dio.dart';

import '../../../auth_driver/domain/entities/driver.dart';
import '../../domain/entities/vehicle.dart';

class ProfileDriverRemoteDatasource {
  ProfileDriverRemoteDatasource(this._dio);

  final Dio _dio;

  Future<Driver> getProfile() async {
    final response = await _dio.get('/api/v1/drivers/me');
    return Driver.fromJson(response.data as Map<String, dynamic>);
  }

  Future<Driver> updateProfile(Map<String, dynamic> data) async {
    final response = await _dio.patch('/api/v1/drivers/me', data: data);
    return Driver.fromJson(response.data as Map<String, dynamic>);
  }

  Future<Vehicle> getVehicle() async {
    final response = await _dio.get('/api/v1/drivers/me/vehicle');
    return Vehicle.fromJson(response.data as Map<String, dynamic>);
  }

  Future<void> updateFcmToken(String token) async {
    await _dio.post(
      '/api/v1/drivers/me/fcm-token',
      data: {'token': token, 'platform': 'ANDROID'},
    );
  }
}
