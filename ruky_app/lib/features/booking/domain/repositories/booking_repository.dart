import '../entities/booking.dart';
import '../entities/booking_flow.dart';

abstract class BookingRepository {
  // Booking flow inputs (catalog / pricing / payments)
  Future<List<BookingStop>> getRouteStops(String routeId);
  Future<String?> getRouteName(String routeId);
  Future<List<BookingScheduleOption>> getSchedules({
    required String routeId,
    required String date,
  });
  Future<FareQuote> getQuote({
    required String routeId,
    required String scheduleId,
    required String date,
    required String pickupStopId,
    required String dropoffStopId,
    required int seats,
  });
  Future<List<BookingPaymentMethod>> getPaymentMethods();

  /// Uploads a bank-transfer receipt; returns its receiptId.
  Future<String> uploadTransferReceipt(String path, String filename);

  /// Free/occupied seats and unit (vehicle + driver) of schedule+date.
  Future<SeatMap> getSeatMap({
    required String routeId,
    required String scheduleId,
    required String date,
    String? pickupStopId,
  });

  // booking-service
  Future<CreatedBooking> createBooking(
    CreateBookingParams params, {
    required String idempotencyKey,
  });
  Future<Booking> getBooking(String id);
  Future<BookingPage> getMyBookings({
    int page = 1,
    int limit = 20,
    List<String>? statuses,
    String? dateFrom,
    String? dateTo,
  });

  /// Returns the backend message describing refund/fee, if any.
  Future<String?> cancelBooking(String id, String reason);

  /// Fills route and stop names from catalog-service (best effort).
  Future<List<Booking>> enrich(List<Booking> bookings);
}
