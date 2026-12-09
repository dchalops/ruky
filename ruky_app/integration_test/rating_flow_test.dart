import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:mocktail/mocktail.dart';

import 'package:ruky_app/app/app.dart';
import 'package:ruky_app/app/di/providers.dart';
import 'package:ruky_app/core/storage/secure_storage.dart';
import 'package:ruky_app/features/booking/domain/entities/booking.dart';
import 'package:ruky_app/features/rating/data/datasources/rating_remote_datasource.dart';
import 'package:ruky_app/features/rating/presentation/providers/rating_provider.dart';
import 'package:ruky_app/features/trip_history/domain/entities/trip_detail.dart';
import 'package:ruky_app/features/trip_history/domain/repositories/trip_repository.dart';
import 'package:ruky_app/features/trip_history/presentation/providers/trip_provider.dart';

class MockTokenStorage extends Mock implements TokenStorage {}

class MockTripRepository extends Mock implements TripRepository {}

class MockRatingDatasource extends Mock implements RatingRemoteDatasource {}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  late MockTokenStorage mockToken;
  late MockTripRepository mockTripRepo;
  late MockRatingDatasource mockRating;

  final completedBooking = Booking(
    id: 'b-2',
    routeId: 'r-1',
    tripInstanceId: 't-2',
    boardingStopId: 's-1',
    alightingStopId: 's-3',
    passengers: 1,
    totalAmount: 0.35,
    status: 'COMPLETED',
    rawStatus: 'COMPLETED',
    routeName: 'Ecovía Norte-Sur',
    createdAt: DateTime.now(),
  );

  final tripDetail = TripDetail(
    id: 'b-2',
    bookingId: 'b-2',
    routeId: 'r-1',
    routeName: 'Ecovía Norte-Sur',
    status: 'COMPLETED',
    rawStatus: 'COMPLETED',
    totalAmount: 0.35,
    passengers: 1,
    hasRating: false,
    boardingStopName: 'Terminal Norte',
    alightingStopName: 'Terminal Sur',
  );

  setUp(() {
    mockToken = MockTokenStorage();
    mockTripRepo = MockTripRepository();
    mockRating = MockRatingDatasource();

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
        items: [completedBooking],
        page: 1,
        totalPages: 1,
        total: 1,
      ),
    );
    when(() => mockTripRepo.getTripDetail(any()))
        .thenAnswer((_) async => tripDetail);
    when(() => mockRating.submitRating(
          bookingId: any(named: 'bookingId'),
          score: any(named: 'score'),
          comment: any(named: 'comment'),
          tipAmount: any(named: 'tipAmount'),
        )).thenAnswer((_) async => {
          'id': 'rat-1',
          'bookingId': 'b-2',
          'score': 5,
        });
  });

  testWidgets('rating flow: trips → detail → rate → 5 stars → submit',
      (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          tokenStorageProvider.overrideWithValue(mockToken),
          tripRepositoryProvider.overrideWithValue(mockTripRepo),
          ratingRemoteDatasourceProvider.overrideWithValue(mockRating),
        ],
        child: const RukyApp(),
      ),
    );

    await tester.pumpAndSettle(const Duration(seconds: 2));

    // Navigate to trips tab
    await tester.tap(find.text('Viajes'));
    await tester.pumpAndSettle();

    // Tap completed trip
    await tester.tap(find.text('Ecovía Norte-Sur').first);
    await tester.pumpAndSettle();

    // Should see rating banner since hasRating=false
    expect(find.text('Como fue tu viaje?'), findsOneWidget);

    // Tap rating banner
    await tester.tap(find.text('Como fue tu viaje?'));
    await tester.pumpAndSettle();

    // Rating page — tap 5th star
    final stars = find.byIcon(Icons.star_border);
    if (stars.evaluate().length >= 5) {
      await tester.tap(stars.at(4)); // 5th star
      await tester.pump();
    }

    // Submit
    final submitButton = find.text('Enviar calificacion');
    expect(submitButton, findsOneWidget);
    await tester.tap(submitButton);
    await tester.pumpAndSettle();

    // Verify rating was submitted
    verify(() => mockRating.submitRating(
          bookingId: 'b-2',
          score: 5,
          comment: any(named: 'comment'),
          tipAmount: any(named: 'tipAmount'),
        )).called(1);

    // Snackbar confirmation
    expect(find.text('Calificacion enviada'), findsOneWidget);
  });
}
