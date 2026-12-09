import '../../../booking/domain/entities/booking.dart';
import '../entities/trip_detail.dart';

abstract class TripRepository {
  /// [statusFilter] is a UI status (CONFIRMED, IN_PROGRESS, COMPLETED,
  /// CANCELLED) mapped to booking-service statuses.
  Future<BookingPage> getTrips({
    int page = 1,
    int limit = 20,
    String? statusFilter,
    DateTime? dateFrom,
    DateTime? dateTo,
  });
  Future<TripDetail> getTripDetail(String bookingId);

  /// Returns the backend message (refund / fee applied), if any.
  Future<String?> cancelBooking(String bookingId, String reason);
}
