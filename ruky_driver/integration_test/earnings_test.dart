import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:mocktail/mocktail.dart';

import 'package:ruky_driver/app/app.dart';
import 'package:ruky_driver/app/di/providers.dart';
import 'package:ruky_driver/core/storage/secure_storage.dart';
import 'package:ruky_driver/features/auth_driver/data/datasources/auth_driver_remote_datasource.dart';
import 'package:ruky_driver/features/auth_driver/domain/entities/driver.dart';
import 'package:ruky_driver/features/earnings/data/datasources/earnings_remote_datasource.dart';
import 'package:ruky_driver/features/earnings/domain/entities/earning_summary.dart';
import 'package:ruky_driver/features/home_driver/data/datasources/home_driver_remote_datasource.dart';
import 'package:ruky_driver/features/home_driver/domain/entities/driver_status.dart';

class MockTokenStorage extends Mock implements TokenStorage {}

class MockAuthDriverDatasource extends Mock
    implements AuthDriverRemoteDatasource {}

class MockHomeDriverDatasource extends Mock
    implements HomeDriverRemoteDatasource {}

class MockEarningsDatasource extends Mock
    implements EarningsRemoteDatasource {}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  late MockTokenStorage mockToken;
  late MockAuthDriverDatasource mockAuth;
  late MockHomeDriverDatasource mockHome;
  late MockEarningsDatasource mockEarnings;

  const testDriver = Driver(
    id: 'd-1',
    phone: '+593999999999',
    firstName: 'Carlos',
    lastName: 'Pérez',
    role: 'DRIVER',
    kycStatus: 'APPROVED',
    rating: 4.8,
    totalTrips: 120,
  );

  final now = DateTime.now();
  final testSummary = EarningSummary(
    totalEarnings: 85.50,
    totalTrips: 24,
    totalTips: 12.00,
    periodStart: now.subtract(const Duration(days: 7)),
    periodEnd: now,
    dailyBreakdown: [
      DailyEarning(
        date: now.subtract(const Duration(days: 6)),
        earnings: 12.50,
        trips: 3,
        tips: 2.00,
      ),
      DailyEarning(
        date: now.subtract(const Duration(days: 5)),
        earnings: 15.00,
        trips: 4,
        tips: 1.50,
      ),
      DailyEarning(
        date: now.subtract(const Duration(days: 4)),
        earnings: 10.00,
        trips: 3,
        tips: 0.00,
      ),
      DailyEarning(
        date: now.subtract(const Duration(days: 3)),
        earnings: 18.00,
        trips: 5,
        tips: 3.00,
      ),
      DailyEarning(
        date: now.subtract(const Duration(days: 2)),
        earnings: 8.00,
        trips: 2,
        tips: 1.00,
      ),
      DailyEarning(
        date: now.subtract(const Duration(days: 1)),
        earnings: 14.00,
        trips: 4,
        tips: 2.50,
      ),
      DailyEarning(
        date: now,
        earnings: 8.00,
        trips: 3,
        tips: 2.00,
      ),
    ],
  );

  setUp(() {
    mockToken = MockTokenStorage();
    mockAuth = MockAuthDriverDatasource();
    mockHome = MockHomeDriverDatasource();
    mockEarnings = MockEarningsDatasource();

    when(() => mockToken.hasTokens()).thenAnswer((_) async => true);
    when(() => mockToken.getAccessToken()).thenAnswer((_) async => 'token');
    when(() => mockAuth.getProfile()).thenAnswer((_) async => testDriver);
    when(() => mockHome.getStatus()).thenAnswer(
      (_) async => const DriverOnlineStatus(
        isOnline: false,
        earningsToday: 8.00,
        tripsToday: 3,
      ),
    );
    when(() => mockHome.getNextTrip()).thenAnswer((_) async => null);
    when(
      () => mockEarnings.getEarnings(
        from: any(named: 'from'),
        to: any(named: 'to'),
      ),
    ).thenAnswer((_) async => testSummary);
    when(() => mockEarnings.getPayouts()).thenAnswer((_) async => []);
    when(() => mockEarnings.requestPayout(any())).thenAnswer(
      (_) async => Payout(
        id: 'p-1',
        amount: 50.00,
        status: 'REQUESTED',
        requestedAt: now,
      ),
    );
  });

  testWidgets('earnings page: shows chart + summary + request payout',
      (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          tokenStorageProvider.overrideWithValue(mockToken),
          authDriverDatasourceProvider.overrideWithValue(mockAuth),
          homeDriverDatasourceProvider.overrideWithValue(mockHome),
          earningsDatasourceProvider.overrideWithValue(mockEarnings),
        ],
        child: const RukyDriverApp(),
      ),
    );

    await tester.pumpAndSettle(const Duration(seconds: 2));

    // Navigate to earnings tab
    await tester.tap(find.text('Ganancias'));
    await tester.pumpAndSettle();

    // Should see summary
    expect(find.text('\$85.50'), findsOneWidget);
    expect(find.text('24'), findsOneWidget);
    expect(find.text('\$12.00'), findsOneWidget);

    // Request payout
    await tester.tap(find.text('Solicitar retiro'));
    await tester.pumpAndSettle();

    // Dialog appears
    expect(find.text('Solicitar retiro'), findsWidgets);

    // Enter amount and submit
    await tester.enterText(find.byType(TextField).last, '50');
    await tester.tap(find.text('Solicitar').last);
    await tester.pumpAndSettle();

    verify(() => mockEarnings.requestPayout(50.0)).called(1);
    expect(find.text('Retiro solicitado'), findsOneWidget);
  });

  testWidgets('earnings page: switch period to month', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          tokenStorageProvider.overrideWithValue(mockToken),
          authDriverDatasourceProvider.overrideWithValue(mockAuth),
          homeDriverDatasourceProvider.overrideWithValue(mockHome),
          earningsDatasourceProvider.overrideWithValue(mockEarnings),
        ],
        child: const RukyDriverApp(),
      ),
    );

    await tester.pumpAndSettle(const Duration(seconds: 2));

    // Navigate to earnings
    await tester.tap(find.text('Ganancias'));
    await tester.pumpAndSettle();

    // Switch to month
    await tester.tap(find.text('Mes'));
    await tester.pumpAndSettle();

    // Should re-fetch with month range
    verify(
      () => mockEarnings.getEarnings(
        from: any(named: 'from'),
        to: any(named: 'to'),
      ),
    ).called(greaterThanOrEqualTo(2));
  });
}
