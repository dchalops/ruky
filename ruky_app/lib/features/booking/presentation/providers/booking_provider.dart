import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:uuid/uuid.dart';

import '../../../../app/di/providers.dart';
import '../../../../core/utils/service_time.dart';
import '../../data/datasources/booking_remote_datasource.dart';
import '../../data/repositories/booking_repository_impl.dart';
import '../../domain/entities/booking.dart';
import '../../domain/entities/booking_flow.dart';
import '../../domain/repositories/booking_repository.dart';
import '../widgets/transfer_payment_panel.dart';

final bookingRemoteDatasourceProvider =
    Provider<BookingRemoteDatasource>((ref) {
  return BookingRemoteDatasource(ref.watch(dioProvider));
});

final bookingRepositoryProvider = Provider<BookingRepository>((ref) {
  return BookingRepositoryImpl(ref.watch(bookingRemoteDatasourceProvider));
});

/// booking-service accepts 1–4 seats per booking.
const maxSeatsPerBooking = 4;

// ── Booking flow data ──

/// Ordered stops of a route (catalog-service).
final bookingRouteStopsProvider = FutureProvider.autoDispose
    .family<List<BookingStop>, String>((ref, routeId) {
  return ref.watch(bookingRepositoryProvider).getRouteStops(routeId);
});

final bookingRouteNameProvider =
    FutureProvider.autoDispose.family<String?, String>((ref, routeId) {
  return ref.watch(bookingRepositoryProvider).getRouteName(routeId);
});

/// Schedules operating on a date (catalog-service availability).
final bookingSchedulesProvider = FutureProvider.autoDispose
    .family<List<BookingScheduleOption>, ({String routeId, String date})>(
  (ref, params) {
    return ref
        .watch(bookingRepositoryProvider)
        .getSchedules(routeId: params.routeId, date: params.date);
  },
);

typedef QuoteRequest = ({
  String routeId,
  String scheduleId,
  String date,
  String pickupStopId,
  String dropoffStopId,
  int seats,
});

/// Shared fare quote (pricing-service); its id becomes `fareQuoteId`.
final bookingQuoteProvider =
    FutureProvider.autoDispose.family<FareQuote, QuoteRequest>((ref, q) {
  return ref.watch(bookingRepositoryProvider).getQuote(
        routeId: q.routeId,
        scheduleId: q.scheduleId,
        date: q.date,
        pickupStopId: q.pickupStopId,
        dropoffStopId: q.dropoffStopId,
        seats: q.seats,
      );
});

typedef SeatMapRequest = ({
  String routeId,
  String scheduleId,
  String date,
  String? pickupStopId,
});

/// Seats + unit of the vehicle a booking for schedule+date would join.
final bookingSeatMapProvider =
    FutureProvider.autoDispose.family<SeatMap, SeatMapRequest>((ref, q) {
  return ref.watch(bookingRepositoryProvider).getSeatMap(
        routeId: q.routeId,
        scheduleId: q.scheduleId,
        date: q.date,
        pickupStopId: q.pickupStopId,
      );
});

/// The passenger's saved payment methods (payment-service).
final bookingPaymentMethodsProvider =
    FutureProvider.autoDispose<List<BookingPaymentMethod>>((ref) async {
  // Shared routes are paid before reserving: cash is for private rides only.
  final all = await ref.watch(bookingRepositoryProvider).getPaymentMethods();
  return all.where((m) => !m.isCash).toList();
});

// ── Booking flow state ──

sealed class BookingState {
  const BookingState();
}

class BookingIdle extends BookingState {
  const BookingIdle();
}

class BookingLoading extends BookingState {
  const BookingLoading();
}

class BookingSuccess extends BookingState {
  const BookingSuccess(this.booking);
  final CreatedBooking booking;
}

class BookingError extends BookingState {
  const BookingError(this.message, {this.type});
  final String message;

  /// RFC 7807 type (e.g. FARE_EXPIRED → the quote must be refreshed).
  final String? type;
}

final createBookingProvider =
    StateNotifierProvider<CreateBookingNotifier, BookingState>((ref) {
  return CreateBookingNotifier(ref.watch(bookingRepositoryProvider));
});

class CreateBookingNotifier extends StateNotifier<BookingState> {
  CreateBookingNotifier(this._repository) : super(const BookingIdle());

  final BookingRepository _repository;

  // Retrying the same intent reuses its Idempotency-Key; any change in the
  // payload (other quote, seats, payment method) gets a new one.
  String? _keySignature;
  String? _idempotencyKey;

  String _keyFor(CreateBookingParams params) {
    if (_keySignature != params.signature || _idempotencyKey == null) {
      _keySignature = params.signature;
      _idempotencyKey = const Uuid().v4();
    }
    return _idempotencyKey!;
  }

  Future<void> create(CreateBookingParams params) async {
    state = const BookingLoading();
    try {
      final booking = await _repository.createBooking(
        params,
        idempotencyKey: _keyFor(params),
      );
      _keySignature = null;
      _idempotencyKey = null;
      state = BookingSuccess(booking);
    } on Exception catch (e) {
      state = BookingError(bookingErrorMessage(e), type: bookingErrorType(e));
    }
  }

  void reset() => state = const BookingIdle();
}

// ── Payment saga outcome ──

/// booking-service status of a just-created booking, polled while the payment
/// saga runs (PENDING_PAYMENT → PAID/ASSIGNED, or CANCELLED_SYSTEM when the
/// payment fails). Stops at the first other status or after ~60 s.
final bookingPaymentStatusProvider =
    StreamProvider.autoDispose.family<String, String>((ref, bookingId) async* {
  final repo = ref.watch(bookingRepositoryProvider);
  const interval = Duration(seconds: 2);
  const maxPolls = 30;
  for (var i = 0; i < maxPolls; i++) {
    final booking = await repo.getBooking(bookingId);
    final status = booking.rawStatus.toUpperCase();
    yield status;
    if (status != pendingPaymentStatus) return;
    await Future<void>.delayed(interval);
  }
});

/// booking-service status while payment-service processes the booking.
const pendingPaymentStatus = 'PENDING_PAYMENT';

// ── My bookings ──

final myBookingsProvider =
    FutureProvider.autoDispose<List<Booking>>((ref) async {
  final repo = ref.watch(bookingRepositoryProvider);
  final page = await repo.getMyBookings();
  return page.items;
});

// ── Booking flow selections ──

final selectedBoardingStopProvider = StateProvider<String?>((ref) => null);
final selectedAlightingStopProvider = StateProvider<String?>((ref) => null);
final selectedScheduleProvider = StateProvider<String?>((ref) => null);

/// Travel date (yyyy-MM-dd), defaults to today.
final selectedDateProvider = StateProvider<String>(
  (ref) => DateFormat('yyyy-MM-dd').format(serviceNow()),
);
final selectedPassengersProvider = StateProvider<int>((ref) => 1);

/// Seats picked on the vehicle drawing (1..capacity, at most
/// [maxSeatsPerBooking]). Their count is the number of passengers.
final selectedSeatsProvider = StateProvider<Set<int>>((ref) => <int>{});

/// Unit (driver trip id) chosen in the seat map; null → first unit.
final selectedUnitProvider = StateProvider<String?>((ref) => null);

/// Selected payment method id (payment-service); null → default method.
final selectedPaymentMethodProvider = StateProvider<String?>((ref) => null);

/// Clears the selections once a booking was created.
void resetBookingSelections(WidgetRef ref) {
  ref
    ..invalidate(selectedBoardingStopProvider)
    ..invalidate(selectedAlightingStopProvider)
    ..invalidate(selectedScheduleProvider)
    ..invalidate(selectedDateProvider)
    ..invalidate(selectedPassengersProvider)
    ..invalidate(selectedSeatsProvider)
    ..invalidate(selectedUnitProvider)
    ..invalidate(selectedPaymentMethodProvider)
    ..invalidate(transferProofProvider);
}
