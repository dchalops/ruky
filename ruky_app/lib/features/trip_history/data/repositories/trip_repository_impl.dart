import 'package:intl/intl.dart';

import '../../../booking/domain/entities/booking.dart';
import '../../../booking/domain/repositories/booking_repository.dart';
import '../../domain/entities/trip_detail.dart';
import '../../domain/repositories/trip_repository.dart';
import '../datasources/trip_remote_datasource.dart';

class TripRepositoryImpl implements TripRepository {
  const TripRepositoryImpl(this._remote, this._bookings);

  final TripRemoteDatasource _remote;

  /// Used to enrich bookings with route/stop names (catalog-service).
  final BookingRepository _bookings;

  @override
  Future<BookingPage> getTrips({
    int page = 1,
    int limit = 20,
    String? statusFilter,
    DateTime? dateFrom,
    DateTime? dateTo,
  }) async {
    final fmt = DateFormat('yyyy-MM-dd');
    final data = await _remote.getTrips(
      page: page,
      limit: limit,
      statuses: statusFilter != null
          ? bookingStatusGroups[statusFilter] ?? [statusFilter]
          : null,
      dateFrom: dateFrom != null ? fmt.format(dateFrom) : null,
      dateTo: dateTo != null ? fmt.format(dateTo) : null,
    );
    final items = (data['data'] as List<dynamic>? ?? const [])
        .map((e) => Booking.fromJson(e as Map<String, dynamic>))
        .toList();
    return BookingPage(
      items: await _bookings.enrich(items),
      page: data['page'] as int? ?? page,
      totalPages: data['totalPages'] as int? ?? page,
      total: data['total'] as int? ?? items.length,
    );
  }

  @override
  Future<TripDetail> getTripDetail(String bookingId) async {
    final data = await _remote.getTripDetail(bookingId);
    final booking = (await _bookings.enrich([Booking.fromJson(data)])).first;
    return TripDetail.fromBooking(booking);
  }

  @override
  Future<String?> cancelBooking(String bookingId, String reason) async {
    final data = await _remote.cancelBooking(bookingId, reason);
    return data['message'] as String?;
  }
}
