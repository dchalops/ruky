import 'package:dio/dio.dart';

class RatingRemoteDatasource {
  const RatingRemoteDatasource(this._dio);

  final Dio _dio;

  Future<Map<String, dynamic>> submitRating({
    required String bookingId,
    required int score,
    String? comment,
    double? tipAmount,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '/api/v1/ratings',
      data: {
        'bookingId': bookingId,
        'score': score,
        if (comment != null && comment.isNotEmpty) 'comment': comment,
        if (tipAmount != null && tipAmount > 0) 'tipAmount': tipAmount,
      },
    );
    return response.data!;
  }
}
