import 'package:dio/dio.dart';
import 'package:image_picker/image_picker.dart';

class ProfileRemoteDatasource {
  const ProfileRemoteDatasource(this._dio);

  final Dio _dio;

  Future<Map<String, dynamic>> updateProfile({
    required String firstName,
    required String lastName,
    String? email,
    String? bloodType,
    String? birthday,
  }) async {
    final response = await _dio.patch<Map<String, dynamic>>(
      '/api/v1/users/me',
      data: {
        'firstName': firstName,
        'lastName': lastName,
        if (email != null) 'email': email,
        'bloodType': bloodType ?? '', // '' clears it
        'birthday': birthday ?? '', // "MM-DD"; '' clears it
      },
    );
    return response.data!;
  }

  Future<String> uploadAvatar(XFile image) async {
    final formData = FormData.fromMap({
      'avatar': await MultipartFile.fromFile(
        image.path,
        filename: image.name,
      ),
    });
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/users/me/avatar',
      data: formData,
    );
    return response.data!['avatarUrl'] as String;
  }

  // Emergency contacts
  Future<List<Map<String, dynamic>>> getEmergencyContacts() async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/users/me/emergency-contacts',
    );
    return (response.data!['data'] as List<dynamic>)
        .cast<Map<String, dynamic>>();
  }

  Future<Map<String, dynamic>> addEmergencyContact({
    required String name,
    required String phone,
    required String relationship,
    required bool isPrimary,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/users/me/emergency-contacts',
      data: {
        'name': name,
        'phone': phone,
        'relationship': relationship,
        'isPrimary': isPrimary,
      },
    );
    return response.data!;
  }

  Future<void> deleteEmergencyContact(String id) async {
    await _dio.delete<void>('/api/v1/users/me/emergency-contacts/$id');
  }

  // Favorite locations
  Future<List<Map<String, dynamic>>> getFavoriteLocations() async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/users/me/favorites',
    );
    return (response.data!['data'] as List<dynamic>)
        .cast<Map<String, dynamic>>();
  }

  Future<Map<String, dynamic>> addFavoriteLocation({
    required String label,
    required String address,
    required double lat,
    required double lng,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/users/me/favorites',
      data: {
        'label': label,
        'address': address,
        'lat': lat,
        'lng': lng,
      },
    );
    return response.data!;
  }

  Future<void> deleteFavoriteLocation(String id) async {
    await _dio.delete<void>('/api/v1/users/me/favorites/$id');
  }

  Future<void> deleteAccount() async {
    await _dio.delete<void>('/api/v1/users/me');
  }
}
