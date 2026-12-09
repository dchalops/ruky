import 'package:dio/dio.dart';

class PaymentRemoteDatasource {
  const PaymentRemoteDatasource(this._dio);

  final Dio _dio;

  Future<List<Map<String, dynamic>>> getPaymentMethods() async {
    final response = await _dio.get<Map<String, dynamic>>(
      '/api/v1/payments/methods',
    );
    return (response.data!['data'] as List<dynamic>)
        .cast<Map<String, dynamic>>();
  }

  Future<void> setDefaultPaymentMethod(String id) async {
    await _dio.patch<void>('/api/v1/payments/methods/$id/default');
  }

  Future<void> deletePaymentMethod(String id) async {
    await _dio.delete<void>('/api/v1/payments/methods/$id');
  }

  Future<String> getAddCardUrl() async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/payments/methods/setup',
    );
    return response.data!['url'] as String;
  }
}
