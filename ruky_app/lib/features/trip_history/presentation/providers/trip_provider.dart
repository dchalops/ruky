import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../../booking/data/datasources/booking_remote_datasource.dart';
import '../../../booking/domain/entities/booking.dart';
import '../../../booking/presentation/providers/booking_provider.dart';
import '../../data/datasources/trip_remote_datasource.dart';
import '../../data/repositories/trip_repository_impl.dart';
import '../../domain/entities/trip_detail.dart';
import '../../domain/repositories/trip_repository.dart';

final tripRemoteDatasourceProvider = Provider<TripRemoteDatasource>((ref) {
  return TripRemoteDatasource(ref.watch(dioProvider));
});

final tripRepositoryProvider = Provider<TripRepository>((ref) {
  return TripRepositoryImpl(
    ref.watch(tripRemoteDatasourceProvider),
    ref.watch(bookingRepositoryProvider),
  );
});

// ── Filters ──

final tripStatusFilterProvider = StateProvider<String?>((ref) => null);
final tripDateFromProvider = StateProvider<DateTime?>((ref) => null);
final tripDateToProvider = StateProvider<DateTime?>((ref) => null);

// ── Paginated trip list ──

final tripListProvider =
    StateNotifierProvider<TripListNotifier, TripListState>((ref) {
  final repo = ref.watch(tripRepositoryProvider);
  final statusFilter = ref.watch(tripStatusFilterProvider);
  final dateFrom = ref.watch(tripDateFromProvider);
  final dateTo = ref.watch(tripDateToProvider);
  return TripListNotifier(
    repo,
    statusFilter: statusFilter,
    dateFrom: dateFrom,
    dateTo: dateTo,
  );
});

/// Page-based pagination over `GET /api/v1/bookings/me` (page/limit).
class TripListState {
  const TripListState({
    this.trips = const [],
    this.isLoading = false,
    this.hasMore = true,
    this.error,
    this.page = 0,
  });

  final List<Booking> trips;
  final bool isLoading;
  final bool hasMore;
  final String? error;

  /// Last page loaded (0 = none yet).
  final int page;

  TripListState copyWith({
    List<Booking>? trips,
    bool? isLoading,
    bool? hasMore,
    String? error,
    int? page,
  }) {
    return TripListState(
      trips: trips ?? this.trips,
      isLoading: isLoading ?? this.isLoading,
      hasMore: hasMore ?? this.hasMore,
      error: error,
      page: page ?? this.page,
    );
  }
}

class TripListNotifier extends StateNotifier<TripListState> {
  TripListNotifier(
    this._repository, {
    this.statusFilter,
    this.dateFrom,
    this.dateTo,
  }) : super(const TripListState()) {
    loadMore();
  }

  final TripRepository _repository;
  final String? statusFilter;
  final DateTime? dateFrom;
  final DateTime? dateTo;

  Future<void> loadMore() async {
    if (state.isLoading || !state.hasMore) return;
    state = state.copyWith(isLoading: true);

    try {
      final result = await _repository.getTrips(
        page: state.page + 1,
        statusFilter: statusFilter,
        dateFrom: dateFrom,
        dateTo: dateTo,
      );
      state = state.copyWith(
        trips: [...state.trips, ...result.items],
        isLoading: false,
        hasMore: result.hasMore,
        page: result.page,
      );
    } on Exception catch (e) {
      state = state.copyWith(isLoading: false, error: bookingErrorMessage(e));
    }
  }

  Future<void> refresh() async {
    state = const TripListState();
    await loadMore();
  }
}

// ── Trip detail ──

final tripDetailProvider =
    FutureProvider.autoDispose.family<TripDetail, String>((ref, id) async {
  final repo = ref.watch(tripRepositoryProvider);
  return repo.getTripDetail(id);
});

// ── Cancel booking ──

sealed class CancelState {
  const CancelState();
}

class CancelIdle extends CancelState {
  const CancelIdle();
}

class CancelLoading extends CancelState {
  const CancelLoading();
}

class CancelSuccess extends CancelState {
  const CancelSuccess([this.message]);

  /// Backend summary of the policy applied (refund / fee).
  final String? message;
}

class CancelError extends CancelState {
  const CancelError(this.message);
  final String message;
}

final cancelBookingProvider =
    StateNotifierProvider<CancelBookingNotifier, CancelState>((ref) {
  return CancelBookingNotifier(ref.watch(tripRepositoryProvider));
});

class CancelBookingNotifier extends StateNotifier<CancelState> {
  CancelBookingNotifier(this._repository) : super(const CancelIdle());

  final TripRepository _repository;

  Future<void> cancel(String bookingId, String reason) async {
    state = const CancelLoading();
    try {
      final message = await _repository.cancelBooking(bookingId, reason);
      state = CancelSuccess(message);
    } on Exception catch (e) {
      state = CancelError(bookingErrorMessage(e));
    }
  }
}
