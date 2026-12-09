import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:mocktail/mocktail.dart';

import 'package:ruky_driver/app/app.dart';
import 'package:ruky_driver/app/di/providers.dart';
import 'package:ruky_driver/core/storage/secure_storage.dart';
import 'package:ruky_driver/features/auth_driver/data/datasources/auth_driver_remote_datasource.dart';
import 'package:ruky_driver/features/auth_driver/domain/entities/driver.dart';
import 'package:ruky_driver/features/home_driver/data/datasources/home_driver_remote_datasource.dart';
import 'package:ruky_driver/features/home_driver/domain/entities/driver_status.dart';
import 'package:ruky_driver/features/home_driver/domain/entities/next_trip.dart';
import 'package:ruky_driver/features/trip_execution/data/datasources/trip_execution_remote_datasource.dart';
import 'package:ruky_driver/features/trip_execution/domain/entities/trip_instance.dart';

class MockTokenStorage extends Mock implements TokenStorage {}

class MockAuthDriverDatasource extends Mock
    implements AuthDriverRemoteDatasource {}

class MockHomeDriverDatasource extends Mock
    implements HomeDriverRemoteDatasource {}

class MockTripExecutionDatasource extends Mock
    implements TripExecutionRemoteDatasource {}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  late MockTokenStorage mockToken;
  late MockAuthDriverDatasource mockAuth;
  late MockHomeDriverDatasource mockHome;
  late MockTripExecutionDatasource mockTrip;

  const testDriver = Driver(
    id: 'd-1',
    phone: '+593999999999',
    firstName: 'Carlos',
    lastName: 'Pérez',
    role: 'DRIVER',
    kycStatus: 'APPROVED',
    rating: 4.8,
    totalTrips: 120,
    vehiclePlate: 'ABC-123',
    categoryId: 'cat-1',
    categoryName: 'Ecovía',
  );

  const testTrip = TripInstance(
    id: 't-1',
    routeId: 'r-1',
    routeName: 'Ecovía Norte-Sur',
    departureTime: '07:00',
    status: 'SCHEDULED',
    vehiclePlate: 'ABC-123',
    currentStopIndex: 0,
    stops: [
      TripStop(
        id: 's-1',
        name: 'Terminal Norte',
        lat: -0.1,
        lng: -78.5,
        order: 0,
      ),
      TripStop(
        id: 's-2',
        name: 'El Ejido',
        lat: -0.2,
        lng: -78.5,
        order: 1,
      ),
      TripStop(
        id: 's-3',
        name: 'Terminal Sur',
        lat: -0.3,
        lng: -78.5,
        order: 2,
      ),
    ],
    passengers: [
      TripPassenger(
        bookingId: 'b-1',
        passengerName: 'María García',
        boardingStopId: 's-1',
        boardingStopName: 'Terminal Norte',
        alightingStopId: 's-3',
        alightingStopName: 'Terminal Sur',
        passengers: 1,
        status: 'CONFIRMED',
      ),
    ],
  );

  final startedTrip = TripInstance(
    id: 't-1',
    routeId: 'r-1',
    routeName: 'Ecovía Norte-Sur',
    departureTime: '07:00',
    status: 'IN_PROGRESS',
    vehiclePlate: 'ABC-123',
    currentStopIndex: 0,
    stops: testTrip.stops,
    passengers: testTrip.passengers,
  );

  setUp(() {
    mockToken = MockTokenStorage();
    mockAuth = MockAuthDriverDatasource();
    mockHome = MockHomeDriverDatasource();
    mockTrip = MockTripExecutionDatasource();

    when(() => mockToken.hasTokens()).thenAnswer((_) async => true);
    when(() => mockToken.getAccessToken()).thenAnswer((_) async => 'token');
    when(() => mockAuth.getProfile()).thenAnswer((_) async => testDriver);
    when(() => mockHome.getStatus()).thenAnswer(
      (_) async => const DriverOnlineStatus(
        isOnline: true,
        earningsToday: 12.50,
        tripsToday: 3,
      ),
    );
    when(() => mockHome.getNextTrip()).thenAnswer(
      (_) async => const NextTrip(
        tripInstanceId: 't-1',
        routeName: 'Ecovía Norte-Sur',
        departureTime: '07:00',
        boardingStopName: 'Terminal Norte',
        passengerCount: 1,
      ),
    );
    when(() => mockTrip.getTripInstance(any()))
        .thenAnswer((_) async => testTrip);
    when(() => mockTrip.startTrip(any()))
        .thenAnswer((_) async => startedTrip);
    when(() => mockTrip.boardPassenger(any(), any()))
        .thenAnswer((_) async {});
    when(() => mockTrip.markNoShow(any(), any()))
        .thenAnswer((_) async {});
  });

  testWidgets('trip execution: start trip → board passenger', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          tokenStorageProvider.overrideWithValue(mockToken),
          authDriverDatasourceProvider.overrideWithValue(mockAuth),
          homeDriverDatasourceProvider.overrideWithValue(mockHome),
          tripExecutionDatasourceProvider.overrideWithValue(mockTrip),
        ],
        child: const RukyDriverApp(),
      ),
    );

    await tester.pumpAndSettle(const Duration(seconds: 2));

    // Tap next trip card
    await tester.tap(find.text('Ecovía Norte-Sur').first);
    await tester.pumpAndSettle();

    // Trip execution page — should see start button
    expect(find.text('Iniciar viaje'), findsOneWidget);

    // Start trip
    await tester.tap(find.text('Iniciar viaje'));
    await tester.pumpAndSettle();

    verify(() => mockTrip.startTrip('t-1')).called(1);

    // Should see passenger
    expect(find.text('María García'), findsOneWidget);

    // Board passenger
    await tester.tap(find.text('Abordar'));
    await tester.pumpAndSettle();

    verify(() => mockTrip.boardPassenger('t-1', 'b-1')).called(1);
  });

  testWidgets('trip execution: mark no-show with confirmation',
      (tester) async {
    // Return trip that's already in progress
    when(() => mockTrip.getTripInstance(any()))
        .thenAnswer((_) async => startedTrip);

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          tokenStorageProvider.overrideWithValue(mockToken),
          authDriverDatasourceProvider.overrideWithValue(mockAuth),
          homeDriverDatasourceProvider.overrideWithValue(mockHome),
          tripExecutionDatasourceProvider.overrideWithValue(mockTrip),
        ],
        child: const RukyDriverApp(),
      ),
    );

    await tester.pumpAndSettle(const Duration(seconds: 2));

    // Navigate to trip
    await tester.tap(find.text('Ecovía Norte-Sur').first);
    await tester.pumpAndSettle();

    // Tap no-show button
    await tester.tap(find.text('No show'));
    await tester.pumpAndSettle();

    // Confirm dialog
    expect(find.text('Marcar como no presentado'), findsOneWidget);
    await tester.tap(find.text('Confirmar'));
    await tester.pumpAndSettle();

    verify(() => mockTrip.markNoShow('t-1', 'b-1')).called(1);
  });
}
