import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:mocktail/mocktail.dart';

import 'package:ruky_app/app/app.dart';
import 'package:ruky_app/app/di/providers.dart';
import 'package:ruky_app/core/storage/secure_storage.dart';
import 'package:ruky_app/features/booking/domain/entities/booking.dart';
import 'package:ruky_app/features/trip_history/domain/entities/trip_detail.dart';
import 'package:ruky_app/features/trip_history/domain/repositories/trip_repository.dart';
import 'package:ruky_app/features/trip_history/presentation/providers/trip_provider.dart';

class MockTokenStorage extends Mock implements TokenStorage {}

class MockTripRepository extends Mock implements TripRepository {}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  late MockTokenStorage mockToken;
  late MockTripRepository mockTripRepo;

  final confirmedBooking = Booking(
    id: 'b-1',
    routeId: 'r-1',
    tripInstanceId: 't-1',
    boardingStopId: 's-1',
    alightingStopId: 's-3',
    passengers: 1,
    totalAmount: 0.35,
    status: 'CONFIRMED',
    rawStatus: 'PAID',
    routeName: 'Ecovía Norte-Sur',
    boardingStopName: 'Terminal Norte',
    alightingStopName: 'Terminal Sur',
    createdAt: DateTime.now(),
  );

  final tripDetail = TripDetail(
    id: 'b-1',
    bookingId: 'b-1',
    routeId: 'r-1',
    routeName: 'Ecovía Norte-Sur',
    status: 'CONFIRMED',
    rawStatus: 'PAID', // cancellable in booking-service
    totalAmount: 0.35,
    passengers: 1,
    boardingStopName: 'Terminal Norte',
    alightingStopName: 'Terminal Sur',
  );

  setUp(() {
    mockToken = MockTokenStorage();
    mockTripRepo = MockTripRepository();

    when(() => mockToken.hasTokens()).thenAnswer((_) async => true);
    when(() => mockToken.getAccessToken()).thenAnswer((_) async => 'token');
    when(() => mockTripRepo.getTrips(
          page: any(named: 'page'),
          limit: any(named: 'limit'),
          statusFilter: any(named: 'statusFilter'),
          dateFrom: any(named: 'dateFrom'),
          dateTo: any(named: 'dateTo'),
        )).thenAnswer(
      (_) async => BookingPage(
        items: [confirmedBooking],
        page: 1,
        totalPages: 1,
        total: 1,
      ),
    );
    when(() => mockTripRepo.getTripDetail(any()))
        .thenAnswer((_) async => tripDetail);
    when(() => mockTripRepo.cancelBooking(any(), any())).thenAnswer(
      (_) async => 'Reserva cancelada. Reembolso completo de USD 0.35.',
    );
  });

  testWidgets('cancel booking: trips → detail → cancel → confirm',
      (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          tokenStorageProvider.overrideWithValue(mockToken),
          tripRepositoryProvider.overrideWithValue(mockTripRepo),
        ],
        child: const RukyApp(),
      ),
    );

    await tester.pumpAndSettle(const Duration(seconds: 2));

    // Navigate to trips tab
    await tester.tap(find.text('Viajes'));
    await tester.pumpAndSettle();

    // Tap first trip
    await tester.tap(find.text('Ecovía Norte-Sur').first);
    await tester.pumpAndSettle();

    // Trip detail shows — tap cancel
    final cancelButton = find.text('Cancelar reserva');
    expect(cancelButton, findsOneWidget);
    await tester.tap(cancelButton);
    await tester.pumpAndSettle();

    // Confirm dialog — pick a reason (required by booking-service)
    await tester.tap(find.text('El horario ya no me sirve'));
    await tester.pump();
    final yesButton = find.text('Sí, cancelar');
    expect(yesButton, findsOneWidget);
    await tester.tap(yesButton);
    await tester.pumpAndSettle();

    // Verify cancel was called with the chosen reason
    verify(() => mockTripRepo.cancelBooking('b-1', 'El horario ya no me sirve'))
        .called(1);

    // Snackbar shows the backend's policy message
    expect(
      find.text('Reserva cancelada. Reembolso completo de USD 0.35.'),
      findsOneWidget,
    );
  });
}
