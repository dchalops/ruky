import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../domain/entities/earning_summary.dart';

// Period selection
enum EarningsPeriod { week, month }

final earningsPeriodProvider = StateProvider<EarningsPeriod>(
  (_) => EarningsPeriod.week,
);

// Earnings data
final earningsSummaryProvider =
    FutureProvider.autoDispose<EarningSummary>((ref) async {
  final datasource = ref.watch(earningsDatasourceProvider);
  final period = ref.watch(earningsPeriodProvider);

  final now = DateTime.now();
  final from = switch (period) {
    EarningsPeriod.week => now.subtract(const Duration(days: 7)),
    EarningsPeriod.month => DateTime(now.year, now.month - 1, now.day),
  };

  return datasource.getEarnings(
    from: from.toIso8601String().split('T').first,
    to: now.toIso8601String().split('T').first,
  );
});

// Payouts
final payoutsProvider = FutureProvider.autoDispose<List<Payout>>((ref) async {
  final datasource = ref.watch(earningsDatasourceProvider);
  return datasource.getPayouts();
});

// Request payout
final requestPayoutProvider =
    StateNotifierProvider.autoDispose<RequestPayoutNotifier, AsyncValue<void>>(
        (ref) {
  return RequestPayoutNotifier(ref);
});

class RequestPayoutNotifier extends StateNotifier<AsyncValue<void>> {
  RequestPayoutNotifier(this._ref) : super(const AsyncValue.data(null));

  final Ref _ref;

  /// Returns null on success, or the error message to show.
  Future<String?> request(double amount) async {
    state = const AsyncValue.loading();
    try {
      final datasource = _ref.read(earningsDatasourceProvider);
      await datasource.requestPayout(amount);
      state = const AsyncValue.data(null);
      _ref.invalidate(payoutsProvider);
      _ref.invalidate(earningsSummaryProvider);
      return null;
    } on Exception catch (e, st) {
      state = AsyncValue.error(e, st);
      return payoutErrorMessage(e);
    }
  }
}

/// Message from payment-service (RFC 7807 `detail`), e.g. insufficient balance.
String payoutErrorMessage(Object error) {
  if (error is DioException) {
    final data = error.response?.data;
    if (data is Map && data['detail'] is String) {
      return data['detail'] as String;
    }
  }
  return 'Error al solicitar retiro';
}
