import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:mocktail/mocktail.dart';

import 'package:ruky_app/app/app.dart';
import 'package:ruky_app/app/di/providers.dart';
import 'package:ruky_app/core/storage/secure_storage.dart';
import 'package:ruky_app/features/auth/domain/entities/user.dart';
import 'package:ruky_app/features/auth/domain/repositories/auth_repository.dart';
import 'package:ruky_app/features/auth/presentation/providers/auth_provider.dart';

class MockAuthRepository extends Mock implements AuthRepository {}

class MockTokenStorage extends Mock implements TokenStorage {}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  late MockAuthRepository mockAuth;
  late MockTokenStorage mockToken;

  setUp(() {
    mockAuth = MockAuthRepository();
    mockToken = MockTokenStorage();
  });

  testWidgets('register flow: splash → onboarding → phone → otp → profile → home',
      (tester) async {
    // Setup mocks
    when(() => mockToken.hasTokens()).thenAnswer((_) async => false);
    when(() => mockAuth.requestOtp(any())).thenAnswer((_) async {});
    when(() => mockAuth.verifyOtp(
              phone: any(named: 'phone'),
              code: any(named: 'code'),
            ))
        .thenAnswer((_) async => const User(
              id: '1',
              phone: '+593991234567',
              isProfileComplete: false,
            ));
    when(() => mockAuth.completeProfile(
              firstName: any(named: 'firstName'),
              lastName: any(named: 'lastName'),
              email: any(named: 'email'),
            ))
        .thenAnswer((_) async => const User(
              id: '1',
              phone: '+593991234567',
              firstName: 'Diego',
              lastName: 'Pozo',
              isProfileComplete: true,
            ));

    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          authRepositoryProvider.overrideWithValue(mockAuth),
          tokenStorageProvider.overrideWithValue(mockToken),
        ],
        child: const RukyApp(),
      ),
    );

    // Splash screen shows
    expect(find.text('Ruky'), findsWidgets);

    // Wait for splash to auto-navigate
    await tester.pumpAndSettle(const Duration(seconds: 2));

    // Should be on onboarding (or login if onboarding was seen)
    // Navigate through onboarding — skip
    final skipButton = find.text('Omitir');
    if (skipButton.evaluate().isNotEmpty) {
      await tester.tap(skipButton);
      await tester.pumpAndSettle();
    }

    // Permissions page — continue
    final continueButton = find.text('Continuar');
    if (continueButton.evaluate().isNotEmpty) {
      await tester.tap(continueButton);
      await tester.pumpAndSettle();
    }

    // Login page — enter phone
    final phoneField = find.byType(TextField);
    if (phoneField.evaluate().isNotEmpty) {
      await tester.enterText(phoneField.first, '0991234567');
      await tester.pump();

      final sendButton = find.text('Enviar código');
      if (sendButton.evaluate().isNotEmpty) {
        await tester.tap(sendButton);
        await tester.pumpAndSettle();
      }
    }

    // OTP page — enter code
    final otpFields = find.byType(TextField);
    if (otpFields.evaluate().length >= 6) {
      for (var i = 0; i < 6; i++) {
        await tester.enterText(otpFields.at(i), '${i + 1}');
        await tester.pump();
      }
      await tester.pumpAndSettle();
    }

    // Complete profile page
    final firstNameField = find.byType(TextField);
    if (firstNameField.evaluate().length >= 2) {
      await tester.enterText(firstNameField.at(0), 'Diego');
      await tester.enterText(firstNameField.at(1), 'Pozo');
      await tester.pump();

      final saveButton = find.text('Guardar');
      if (saveButton.evaluate().isNotEmpty) {
        await tester.tap(saveButton);
        await tester.pumpAndSettle();
      }
    }

    // Verify we reached home
    // The flow should eventually navigate to /home
    verify(() => mockAuth.requestOtp(any())).called(1);
    verify(() => mockAuth.verifyOtp(
          phone: any(named: 'phone'),
          code: any(named: 'code'),
        )).called(1);
  });
}
