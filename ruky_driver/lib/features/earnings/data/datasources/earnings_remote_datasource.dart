import 'package:dio/dio.dart';

import '../../domain/entities/earning_summary.dart';

class EarningsRemoteDatasource {
  EarningsRemoteDatasource(this._dio);

  final Dio _dio;

  Future<EarningSummary> getEarnings({
    required String from,
    required String to,
  }) async {
    final response = await _dio.get(
      '/api/v1/drivers/me/earnings',
      queryParameters: {'from': from, 'to': to},
    );
    return EarningSummary.fromJson(response.data as Map<String, dynamic>);
  }

  Future<List<Payout>> getPayouts() async {
    final response = await _dio.get('/api/v1/drivers/me/payouts');
    final list = response.data as List<dynamic>;
    return list.map((p) => Payout.fromJson(p as Map<String, dynamic>)).toList();
  }

  Future<Payout> requestPayout(double amount) async {
    final response = await _dio.post(
      '/api/v1/drivers/me/payouts',
      data: {'amount': amount},
    );
    return Payout.fromJson(response.data as Map<String, dynamic>);
  }
}
