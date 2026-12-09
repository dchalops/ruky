import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:ruky_app/features/auth/domain/repositories/auth_repository.dart';
import 'package:ruky_app/features/auth/presentation/pages/phone_login_page.dart';
import 'package:ruky_app/features/auth/presentation/providers/auth_provider.dart';
import 'package:ruky_app/l10n/gen/app_localizations.dart';
import 'package:flutter_localizations/flutter_localizations.dart';

class MockAuthRepository extends Mock implements AuthRepository {}

void main() {
  late MockAuthRepository mockRepo;

  setUp(() {
    mockRepo = MockAuthRepository();
  });

  Widget buildApp() {
    return ProviderScope(
      overrides: [
        authRepositoryProvider.overrideWithValue(mockRepo),
      ],
      child: const MaterialApp(
        localizationsDelegates: [
          AppLocalizations.delegate,
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        supportedLocales: AppLocalizations.supportedLocales,
        locale: Locale('es'),
        home: PhoneLoginPage(),
      ),
    );
  }

  testWidgets('shows validation error for invalid phone', (tester) async {
    await tester.pumpWidget(buildApp());
    await tester.pumpAndSettle();

    // Tap send without entering phone
    final sendButton = find.text('Continuar');
    await tester.tap(sendButton);
    await tester.pump();

    expect(find.text('Campo requerido'), findsOneWidget);
  });

  testWidgets('shows rate limit error from snackbar', (tester) async {
    when(() => mockRepo.faceChallenge(any()))
        .thenThrow(Exception('rate limited'));

    await tester.pumpWidget(buildApp());
    await tester.pumpAndSettle();

    // Enter valid phone
    final textField = find.byType(TextField);
    await tester.enterText(textField, '0991234567');
    await tester.pump();

    // Tap send
    final sendButton = find.text('Continuar');
    await tester.tap(sendButton);
    await tester.pumpAndSettle();

    expect(find.textContaining('rate limited'), findsOneWidget);
  });
}
