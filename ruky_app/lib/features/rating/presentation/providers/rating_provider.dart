import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../../../core/network/api_exception.dart';
import '../../data/datasources/rating_remote_datasource.dart';
import '../../domain/entities/rating.dart';

final ratingRemoteDatasourceProvider =
    Provider<RatingRemoteDatasource>((ref) {
  return RatingRemoteDatasource(ref.watch(dioProvider));
});

// ── Rating state ──

sealed class RatingState {
  const RatingState();
}

class RatingIdle extends RatingState {
  const RatingIdle();
}

class RatingLoading extends RatingState {
  const RatingLoading();
}

class RatingSuccess extends RatingState {
  const RatingSuccess(this.rating);
  final Rating rating;
}

class RatingError extends RatingState {
  const RatingError(this.message);
  final String message;
}

final submitRatingProvider =
    StateNotifierProvider.autoDispose<SubmitRatingNotifier, RatingState>((ref) {
  return SubmitRatingNotifier(ref.watch(ratingRemoteDatasourceProvider));
});

class SubmitRatingNotifier extends StateNotifier<RatingState> {
  SubmitRatingNotifier(this._remote) : super(const RatingIdle());

  final RatingRemoteDatasource _remote;

  Future<void> submit({
    required String bookingId,
    required int score,
    String? comment,
    double? tipAmount,
  }) async {
    state = const RatingLoading();
    try {
      final data = await _remote.submitRating(
        bookingId: bookingId,
        score: score,
        comment: comment,
        tipAmount: tipAmount,
      );
      state = RatingSuccess(Rating.fromJson(data));
    } on DioException catch (e) {
      final error = e.error;
      state = RatingError(
        error is AppException
            ? error.message
            : 'No se pudo enviar la calificación',
      );
    } on Exception catch (e) {
      state = RatingError(e.toString());
    }
  }
}
