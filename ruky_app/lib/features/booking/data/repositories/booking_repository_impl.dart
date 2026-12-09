import 'package:uuid/uuid.dart';

import '../../domain/entities/booking.dart';
import '../../domain/entities/booking_flow.dart';
import '../../domain/repositories/booking_repository.dart';
import '../datasources/booking_remote_datasource.dart';

class BookingRepositoryImpl implements BookingRepository {
  BookingRepositoryImpl(this._remote);

  final BookingRemoteDatasource _remote;

  // Route data changes rarely: cache names/stops for the app session.
  final Map<String, String?> _routeNames = {};
  final Map<String, List<BookingStop>> _routeStops = {};

  @override
  Future<List<BookingStop>> getRouteStops(String routeId) async {
    final cached = _routeStops[routeId];
    if (cached != null) return cached;
    final data = await _remote.getRouteStops(routeId);
    final stops = data.map(BookingStop.fromJson).toList()
      ..sort((a, b) => a.sequence.compareTo(b.sequence));
    _routeStops[routeId] = stops;
    return stops;
  }

  @override
  Future<String?> getRouteName(String routeId) async {
    if (_routeNames.containsKey(routeId)) return _routeNames[routeId];
    final data = await _remote.getRoute(routeId);
    final name = data['name'] as String?;
    _routeNames[routeId] = name;
    return name;
  }

  @override
  Future<List<BookingScheduleOption>> getSchedules({
    required String routeId,
    required String date,
  }) async {
    final data = await _remote.getAvailability(routeId: routeId, date: date);
    return data.map(BookingScheduleOption.fromJson).toList()
      ..sort((a, b) => a.departureTime.compareTo(b.departureTime));
  }

  @override
  Future<FareQuote> getQuote({
    required String routeId,
    required String scheduleId,
    required String date,
    required String pickupStopId,
    required String dropoffStopId,
    required int seats,
  }) async {
    final data = await _remote.getSharedQuote(
      routeId: routeId,
      scheduleId: scheduleId,
      date: date,
      pickupStopId: pickupStopId,
      dropoffStopId: dropoffStopId,
      seats: seats,
      idempotencyKey: const Uuid().v4(),
    );
    return FareQuote.fromJson(data);
  }

  @override
  Future<List<BookingPaymentMethod>> getPaymentMethods() async {
    final data = await _remote.getPaymentMethods();
    return data.map(BookingPaymentMethod.fromJson).toList();
  }

  @override
  Future<SeatMap> getSeatMap({
    required String routeId,
    required String scheduleId,
    required String date,
    String? pickupStopId,
  }) async {
    final data = await _remote.getSeatMap(
      routeId: routeId,
      scheduleId: scheduleId,
      date: date,
      pickupStopId: pickupStopId,
    );
    return SeatMap.fromJson(data);
  }

  @override
  Future<CreatedBooking> createBooking(
    CreateBookingParams params, {
    required String idempotencyKey,
  }) async {
    final data = await _remote.createBooking(
      routeId: params.routeId,
      scheduleId: params.scheduleId,
      date: params.date,
      seats: params.seats,
      seatNumbers: params.seatNumbers,
      tripInstanceId: params.tripInstanceId,
      pickupStopId: params.pickupStopId,
      dropoffStopId: params.dropoffStopId,
      fareQuoteId: params.fareQuoteId,
      paymentMethodId: params.paymentMethodId,
      passengerNotes: params.passengerNotes,
      transferReference: params.transferReference,
      transferReceiptId: params.transferReceiptId,
      idempotencyKey: idempotencyKey,
    );
    return CreatedBooking.fromJson(data);
  }

  @override
  Future<String> uploadTransferReceipt(String path, String filename) =>
      _remote.uploadTransferReceipt(path, filename);

  @override
  Future<Booking> getBooking(String id) async {
    final data = await _remote.getBooking(id);
    final enriched = await enrich([Booking.fromJson(data)]);
    return enriched.first;
  }

  @override
  Future<BookingPage> getMyBookings({
    int page = 1,
    int limit = 20,
    List<String>? statuses,
    String? dateFrom,
    String? dateTo,
  }) async {
    final data = await _remote.getMyBookings(
      page: page,
      limit: limit,
      statuses: statuses,
      dateFrom: dateFrom,
      dateTo: dateTo,
    );
    final items = (data['data'] as List<dynamic>? ?? const [])
        .map((e) => Booking.fromJson(e as Map<String, dynamic>))
        .toList();
    return BookingPage(
      items: await enrich(items),
      page: data['page'] as int? ?? page,
      totalPages: data['totalPages'] as int? ?? page,
      total: data['total'] as int? ?? items.length,
    );
  }

  @override
  Future<String?> cancelBooking(String id, String reason) async {
    final data = await _remote.cancelBooking(id, reason);
    return data['message'] as String?;
  }

  @override
  Future<List<Booking>> enrich(List<Booking> bookings) async {
    final routeIds =
        bookings.map((b) => b.routeId).where((id) => id.isNotEmpty).toSet();
    for (final routeId in routeIds) {
      try {
        await getRouteName(routeId);
        await getRouteStops(routeId);
      } on Exception {
        // Names are cosmetic: keep the booking without them.
        _routeNames.putIfAbsent(routeId, () => null);
      }
    }
    String? stopName(String routeId, String stopId) {
      for (final s in _routeStops[routeId] ?? const <BookingStop>[]) {
        if (s.id == stopId) return s.name;
      }
      return null;
    }

    return bookings
        .map(
          (b) => b.copyWith(
            routeName: _routeNames[b.routeId],
            boardingStopName: stopName(b.routeId, b.boardingStopId),
            alightingStopName: stopName(b.routeId, b.alightingStopId),
          ),
        )
        .toList();
  }
}
