import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:ruky_app/features/booking/domain/entities/booking.dart';
import 'package:ruky_app/features/booking/domain/entities/booking_flow.dart';
import 'package:ruky_app/features/booking/domain/repositories/booking_repository.dart';
import 'package:ruky_app/features/booking/presentation/providers/booking_provider.dart';

class MockBookingRepository extends Mock implements BookingRepository {}

const _params = CreateBookingParams(
  routeId: 'r-1',
  scheduleId: 'sch-1',
  date: '2026-11-18',
  seats: 2,
  pickupStopId: 's-1',
  dropoffStopId: 's-3',
  fareQuoteId: 'q-1',
  paymentMethodId: 'pm-1',
);

const _created = CreatedBooking(
  bookingId: 'b-1',
  status: 'PENDING_PAYMENT',
  lockedFare: 1.5,
);

DioException _problem(int status, String type, String detail) {
  final options = RequestOptions(path: '/api/v1/bookings');
  return DioException(
    requestOptions: options,
    response: Response<Map<String, dynamic>>(
      requestOptions: options,
      statusCode: status,
      data: {'type': type, 'status': status, 'detail': detail},
    ),
    type: DioExceptionType.badResponse,
  );
}

void main() {
  late MockBookingRepository mockRepo;

  setUpAll(() => registerFallbackValue(_params));

  setUp(() => mockRepo = MockBookingRepository());

  void stubCreate(Future<CreatedBooking> Function() answer) {
    when(
      () => mockRepo.createBooking(
        any(),
        idempotencyKey: any(named: 'idempotencyKey'),
      ),
    ).thenAnswer((_) => answer());
  }

  /// Idempotency keys sent so far, in call order.
  List<String> sentKeys() => verify(
        () => mockRepo.createBooking(
          any(),
          idempotencyKey: captureAny(named: 'idempotencyKey'),
        ),
      ).captured.cast<String>();

  group('CreateBookingNotifier', () {
    test('create transitions to BookingSuccess with the created booking',
        () async {
      stubCreate(() async => _created);

      final notifier = CreateBookingNotifier(mockRepo);
      expect(notifier.state, isA<BookingIdle>());

      await notifier.create(_params);

      expect(notifier.state, isA<BookingSuccess>());
      expect((notifier.state as BookingSuccess).booking.bookingId, 'b-1');
      final captured = verify(
        () => mockRepo.createBooking(
          captureAny(),
          idempotencyKey: any(named: 'idempotencyKey'),
        ),
      ).captured;
      expect(captured.single, same(_params));
    });

    test('create exposes the RFC 7807 detail and type on failure', () async {
      stubCreate(
        () async => throw _problem(410, 'FARE_EXPIRED', 'La cotización ha expirado.'),
      );

      final notifier = CreateBookingNotifier(mockRepo);
      await notifier.create(_params);

      expect(notifier.state, isA<BookingError>());
      final error = notifier.state as BookingError;
      expect(error.message, 'La cotización ha expirado.');
      expect(error.type, 'FARE_EXPIRED');
    });

    test('reset returns to idle', () async {
      stubCreate(() async => _created);
      final notifier = CreateBookingNotifier(mockRepo);
      await notifier.create(_params);
      notifier.reset();
      expect(notifier.state, isA<BookingIdle>());
    });
  });

  group('Idempotency-Key', () {
    final uuidV4 = RegExp(
      r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
    );

    test('is a UUID v4 and is reused when retrying the same request',
        () async {
      stubCreate(() async => throw _problem(503, 'LOCK_TIMEOUT', 'Reintenta'));
      final notifier = CreateBookingNotifier(mockRepo);

      await notifier.create(_params);
      await notifier.create(_params);

      final keys = sentKeys();
      expect(keys, hasLength(2));
      expect(keys.first, matches(uuidV4));
      expect(keys[1], keys[0]);
    });

    test('rotates when the request payload changes', () async {
      stubCreate(() async => throw _problem(503, 'LOCK_TIMEOUT', 'Reintenta'));
      final notifier = CreateBookingNotifier(mockRepo);

      await notifier.create(_params);
      // A new quote (e.g. after changing seats) is a different booking intent.
      await notifier.create(
        const CreateBookingParams(
          routeId: 'r-1',
          scheduleId: 'sch-1',
          date: '2026-11-18',
          seats: 3,
          pickupStopId: 's-1',
          dropoffStopId: 's-3',
          fareQuoteId: 'q-2',
          paymentMethodId: 'pm-1',
        ),
      );

      final keys = sentKeys();
      expect(keys[1], isNot(keys[0]));
    });

    test('rotates after a successful booking', () async {
      stubCreate(() async => _created);
      final notifier = CreateBookingNotifier(mockRepo);

      await notifier.create(_params);
      await notifier.create(_params);

      final keys = sentKeys();
      expect(keys[1], isNot(keys[0]));
    });

    test('signature covers every field of the payload', () {
      const other = CreateBookingParams(
        routeId: 'r-1',
        scheduleId: 'sch-1',
        date: '2026-11-18',
        seats: 2,
        pickupStopId: 's-1',
        dropoffStopId: 's-3',
        fareQuoteId: 'q-1',
        paymentMethodId: 'pm-2',
      );
      expect(other.signature, isNot(_params.signature));
    });
  });

  group('booking status mapping', () {
    const allStatuses = [
      'PENDING_PAYMENT',
      'PAID',
      'ASSIGNED',
      'DRIVER_ON_WAY',
      'DRIVER_ARRIVED',
      'ON_BOARD',
      'COMPLETED',
      'CANCELLED_CLIENT',
      'CANCELLED_SYSTEM',
      'NO_SHOW',
      'REFUNDED',
    ];

    test('every booking-service status belongs to exactly one UI group', () {
      final grouped = bookingStatusGroups.values.expand((s) => s).toList();
      expect(grouped, unorderedEquals(allStatuses));
    });

    test('bookingDisplayStatus maps raw statuses to UI groups', () {
      expect(bookingDisplayStatus('PENDING_PAYMENT'), 'CONFIRMED');
      expect(bookingDisplayStatus('PAID'), 'CONFIRMED');
      expect(bookingDisplayStatus('ASSIGNED'), 'CONFIRMED');
      expect(bookingDisplayStatus('DRIVER_ON_WAY'), 'IN_PROGRESS');
      expect(bookingDisplayStatus('DRIVER_ARRIVED'), 'IN_PROGRESS');
      expect(bookingDisplayStatus('ON_BOARD'), 'IN_PROGRESS');
      expect(bookingDisplayStatus('COMPLETED'), 'COMPLETED');
      expect(bookingDisplayStatus('CANCELLED_CLIENT'), 'CANCELLED');
      expect(bookingDisplayStatus('CANCELLED_SYSTEM'), 'CANCELLED');
      expect(bookingDisplayStatus('NO_SHOW'), 'CANCELLED');
      expect(bookingDisplayStatus('REFUNDED'), 'CANCELLED');
      expect(bookingDisplayStatus('SOMETHING_NEW'), 'SOMETHING_NEW');
    });

    test('cancellable statuses are the ones booking-service accepts', () {
      expect(
        cancellableStatuses,
        {'PENDING_PAYMENT', 'PAID', 'ASSIGNED', 'DRIVER_ON_WAY', 'DRIVER_ARRIVED'},
      );
    });

    test('Booking.fromJson parses a booking-service BookingView', () {
      final booking = Booking.fromJson({
        'id': 'b-1',
        'tripInstanceId': 't-1',
        'userId': 'u-1',
        'seats': 2,
        'pickupStopId': 's-1',
        'dropoffStopId': 's-3',
        'status': 'DRIVER_ON_WAY',
        'lockedFare': '3.0000',
        'currency': 'USD',
        'createdAt': '2026-11-18T12:00:00Z',
        'routeId': 'r-1',
        'scheduleId': 'sch-1',
        'departureDate': '2026-11-18',
        'departureTime': '07:30',
        'tripStatus': 'IN_PROGRESS',
      });

      expect(booking.status, 'IN_PROGRESS');
      expect(booking.rawStatus, 'DRIVER_ON_WAY');
      expect(booking.passengers, 2);
      expect(booking.boardingStopId, 's-1');
      expect(booking.alightingStopId, 's-3');
      expect(booking.totalAmount, 3.0);
      expect(booking.departureTime, '07:30');
      expect(booking.canCancel, isTrue);
    });

    test('finalFare wins over lockedFare and completed bookings cannot be '
        'cancelled', () {
      final booking = Booking.fromJson({
        'id': 'b-2',
        'pickupStopId': 's-1',
        'dropoffStopId': 's-3',
        'status': 'COMPLETED',
        'lockedFare': '3.0000',
        'finalFare': 2.5,
      });
      expect(booking.totalAmount, 2.5);
      expect(booking.status, 'COMPLETED');
      expect(booking.canCancel, isFalse);
    });
  });
}
