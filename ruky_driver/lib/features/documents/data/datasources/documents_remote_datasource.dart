import 'package:dio/dio.dart';

import '../../domain/entities/driver_document.dart';

class DocumentsRemoteDatasource {
  DocumentsRemoteDatasource(this._dio);

  final Dio _dio;

  Future<List<DriverDocument>> getDocuments() async {
    final response = await _dio.get('/api/v1/drivers/me/documents');
    final list = response.data as List<dynamic>;
    return list
        .map((d) => DriverDocument.fromJson(d as Map<String, dynamic>))
        .toList();
  }

  Future<DriverDocument> uploadDocument({
    required String type,
    required String filePath,
  }) async {
    final formData = FormData.fromMap({
      'type': type,
      'file': await MultipartFile.fromFile(
        filePath,
        filename: '${type.toLowerCase()}.jpg',
      ),
    });

    final response = await _dio.post(
      '/api/v1/drivers/me/documents',
      data: formData,
      options: Options(contentType: 'multipart/form-data'),
    );
    return DriverDocument.fromJson(response.data as Map<String, dynamic>);
  }
}
