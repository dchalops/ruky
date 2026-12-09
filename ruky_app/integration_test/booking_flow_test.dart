import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:intl/intl.dart';
import 'package:mocktail/mocktail.dart';

import 'package:ruky_app/app/app.dart';
import 'package:ruky_app/app/di/providers.dart';
import 'package:ruky_app/core/storage/secure_storage.dart';
import 'package:ruky_app/features/booking/domain/entities/booking_flow.dart';
import 'package:ruky_app/features/booking/domain/repositories/booking_repository.dart';
import 'package:ruky_app/features/booking/presentation/providers/booking_provider.dart';
import 'package:ruky_app/features/routes/domain/entities/route.dart';
import 'package:ruky_app/features/routes/domain/repositories/route_repository.dart';
import 'package:ruky_app/features/routes/presentation/providers/route_provider.dart';
import 'package:ruky_app/shared/widgets/app_button.dart';

class MockTokenStorage extends Mock implements TokenStorage {}

class MockRouteRepository extends Mock implements RouteRepository {}

class MockBookingRepository extends Mock implements BookingRepository {}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  late MockTokenStorage mockToken;
  late MockRouteRepository mockRouteRepo;
  late MockBookingRepository mockBookingRepo;

  const routeStops = [
    RouteStop(id: 's-1', name: 'Terminal Norte', lat: -0.1, lng: -78.5, order: 1),
    RouteStop(id: 's-2', name: 'El Ejido', lat: -0.2, lng: -78.5, order: 2),
    RouteStop(id: 's-3', name: 'Terminal Sur', lat: -0.3, lng: -78.5, order: 3),
  ];

  // Home / route detail (routes feature, catalog-service).
  const testRoute = AppRoute(
    id: 'r-1',
    name: 'Ecovía Norte-Sur',
    shortName: 'EC1',
    categoryId: 'cat-1',
    categoryName: 'Ecovía',
    pricePerSeat: 0.35,
    stops: routeStops,
    originName: 'Terminal Norte',
    destinationName: 'Terminal Sur',
    stopsCount: 3,
  );

  // Booking flow data (booking feature).
  const bookingStops = [
    BookingStop(id: 's-1', name: 'Terminal Norte', sequence: 1),
    BookingStop(id: 's-2', name: 'El Ejido', sequence: 2),
    BookingStop(id: 's-3', name: 'Terminal Sur', sequence: 3),
  ];
  const schedule = BookingScheduleOption(
    scheduleId: 'sch-1',
    departureTime: '07:00',
    arrivalTime: '07:45',
    capacity: 4,
  );
  final quote = FareQuote(
    id: 'q-1',
    totalFare: 0.35,
    farePerSeat: 0.35,
    currency: 'USD',
    expiresAt: DateTime.now().add(const Duration(minutes: 10)),
  );
  const card = BookingPaymentMethod(
    id: 'pm-1',
    type: 'CARD',
    brand: 'visa',
    last4: '4242',
    isDefault: true,
  );

  // The flow books for tomorrow so the 07:00 departure is never in the past.
  final now = DateTime.now();
  final tomorrow = DateFormat('yyyy-MM-dd')
      .format(DateTime(now.year, now.month, now.day + 1));

  setUpAll(() {
    registerFallbackValue(
      const CreateBookingParams(
        routeId: '',
        scheduleId: '',
        date: '',
        seats: 1,
        pickupStopId: '',
        dropoffStopId: '',
        fareQuoteId: '',
        paymentMethodId: '',
      ),
    );
  });

  setUp(() {
    mockToken = MockTokenStorage();
    mockRouteRepo = MockRouteRepository();
    mockBookingRepo = MockBookingRepository();

    when(() => mockToken.hasTokens()).thenAnswer((_) async => true);
    when(() => mockToken.getAccessToken()).thenAnswer((_) async => 'token');

    when(() => mockRouteRepo.getNearbyRoutes(
          lat: any(named: 'lat'),
          lng: any(named: 'lng'),
          radiusKm: any(named: 'radiusKm'),
        )).thenAnswer((_) async => [testRoute]);
    when(() => mockRouteRepo.getRouteById(any()))
        .thenAnswer((_) async => testRoute);
    when(() => mockRouteRepo.getSchedules(
          routeId: any(named: 'routeId'),
          date: any(named: 'date'),
        )).thenAnswer((_) async => const [
          RouteSchedule(id: 'sch-1', departureTime: '07:00', availableSeats: 4),
        ]);

    when(() => mockBookingRepo.getRouteStops(any()))
        .thenAnswer((_) async => bookingStops);
    when(() => mockBookingRepo.getRouteName(any()))
        .thenAnswer((_) async => 'Ecovía Norte-Sur');
    when(() => mockBookingRepo.getSchedules(
          routeId: any(named: 'routeId'),
          date: any(named: 'date'),
        )).thenAnswer((_) async => [schedule]);
    when(() => mockBookingRepo.getQuote(
          routeId: any(named: 'routeId'),
          scheduleId: any(named: 'scheduleId'),
          date: any(named: 'date'),
          pickupStopId: any(named: 'pickupStopId'),
          dropoffStopId: any(named: 'dropoffStopId'),
          seats: any(named: 'seats'),
        )).thenAnswer((_) async => quote);
    when(() => mockBookingRepo.getPaymentMethods())
        .thenAnswer((_) async => [card]);
    when(() => mockBookingRepo.createBooking(
          any(),
          idempotencyKey: any(named: 'idempotencyKey'),
        )).thenAnswer(
      (_) async => CreatedBooking(
        bookingId: 'b-1',
        status: 'PENDING_PAYMENT',
        lockedFare: 0.35,
        departureDate: tomorrow,
        departureTime: '07:00',
      ),
    );
  });

  testWidgets(
      'booking flow: home → detail → stops → date + schedule → '
      'quote + payment → confirmation', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          tokenStorageProvider.overrideWithValue(mockToken),
          routeRepositoryProvider.overrideWithValue(mockRouteRepo),
          bookingRepositoryProvider.overrideWithValue(mockBookingRepo),
        ],
        child: const RukyApp(),
      ),
    );

    await tester.pumpAndSettle(const Duration(seconds: 2));

    // Home shows the nearby route
    expect(find.text('Ecovía Norte-Sur'), findsWidgets);
    await tester.tap(find.text('Ecovía Norte-Sur').first);
    await tester.pumpAndSettle();

    // Route detail → "Reservar asiento"
    await tester.tap(find.widgetWithText(AppButton, 'Reservar asiento'));
    await tester.pumpAndSettle();

    // Step 1 — boarding stop (catalog stops via BookingRepository)
    await tester.tap(find.text('Terminal Norte'));
    await tester.pump();
    await tester.tap(find.text('Siguiente'));
    await tester.pumpAndSettle();

    // Step 2 — alighting stop (only stops after the boarding one)
    expect(find.text('Terminal Norte'), findsNothing);
    await tester.tap(find.text('Terminal Sur'));
    await tester.pump();
    await tester.tap(find.text('Siguiente'));
    await tester.pumpAndSettle();

    // Step 3 — travel date + schedule
    await tester.tap(find.text('Mañana'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('07:00'));
    await tester.pump();
    await tester.tap(find.text('Siguiente'));
    await tester.pumpAndSettle();

    // Step 4 — quote and default payment method are loaded
    expect(find.text('\$0.35'), findsWidgets);
    expect(find.text('VISA •••• 4242'), findsOneWidget);
    verify(() => mockBookingRepo.getQuote(
          routeId: 'r-1',
          scheduleId: 'sch-1',
          date: tomorrow,
          pickupStopId: 's-1',
          dropoffStopId: 's-3',
          seats: 1,
        )).called(1);

    await tester.tap(find.widgetWithText(AppButton, 'Confirmar reserva'));
    await tester.pumpAndSettle();

    // Confirmation page
    expect(find.text('Reserva confirmada'), findsOneWidget);

    final captured = verify(() => mockBookingRepo.createBooking(
          captureAny(),
          idempotencyKey: captureAny(named: 'idempotencyKey'),
        )).captured;
    final params = captured[0] as CreateBookingParams;
    expect(params.routeId, 'r-1');
    expect(params.scheduleId, 'sch-1');
    expect(params.date, tomorrow);
    expect(params.seats, 1);
    expect(params.pickupStopId, 's-1');
    expect(params.dropoffStopId, 's-3');
    expect(params.fareQuoteId, 'q-1');
    expect(params.paymentMethodId, 'pm-1');
    expect(captured[1], isA<String>().having((k) => k.length, 'length', 36));
  });
}
