import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:mocktail/mocktail.dart';
import 'package:ruky_app/features/auth/domain/entities/face_challenge.dart';
import 'package:ruky_app/features/auth/domain/entities/user.dart';
import 'package:ruky_app/features/auth/domain/repositories/auth_repository.dart';
import 'package:ruky_app/features/auth/presentation/providers/auth_provider.dart';

class MockAuthRepository extends Mock implements AuthRepository {}

void main() {
  late MockAuthRepository mockRepo;

  setUpAll(() => registerFallbackValue(Uint8List(0)));

  setUp(() {
    mockRepo = MockAuthRepository();
  });

  const phone = '+593991234567';
  final front = Uint8List.fromList([0xff, 0xd8, 1]);
  final turn = Uint8List.fromList([0xff, 0xd8, 2]);
  const challenge = FaceChallenge(
    phone: phone,
    challengeId: 'c-1',
    accountExists: true,
    faceEnrolled: true,
  );

  group('FaceChallengeNotifier', () {
    test('start transitions to FaceChallengeReady on success', () async {
      when(() => mockRepo.faceChallenge(any()))
          .thenAnswer((_) async => challenge);

      final notifier = FaceChallengeNotifier(mockRepo);
      expect(notifier.state, isA<AuthInitial>());

      await notifier.start(phone);

      expect(notifier.state, isA<FaceChallengeReady>());
      expect((notifier.state as FaceChallengeReady).challenge.challengeId, 'c-1');
      verify(() => mockRepo.faceChallenge(phone)).called(1);
    });

    test('start transitions to AuthError on failure', () async {
      when(() => mockRepo.faceChallenge(any()))
          .thenThrow(Exception('rate limited'));

      final notifier = FaceChallengeNotifier(mockRepo);
      await notifier.start(phone);

      expect(notifier.state, isA<AuthError>());
      expect((notifier.state as AuthError).message, contains('rate limited'));
    });
  });

  group('FaceVerifyNotifier', () {
    void stubVerify(Future<User> Function() answer) {
      when(
        () => mockRepo.faceVerify(
          phone: any(named: 'phone'),
          challengeId: any(named: 'challengeId'),
          frontImage: any(named: 'frontImage'),
          turnImage: any(named: 'turnImage'),
          register: any(named: 'register'),
        ),
      ).thenAnswer((_) => answer());
    }

    test('verify transitions to AuthAuthenticated on success', () async {
      const user = User(
        id: '1',
        phone: phone,
        firstName: 'Diego',
        isProfileComplete: true,
      );
      stubVerify(() async => user);

      final notifier = FaceVerifyNotifier(mockRepo);
      await notifier.verify(
        phone: phone,
        challengeId: 'c-1',
        register: false,
        frontImage: front,
        turnImage: turn,
      );

      expect(notifier.state, isA<AuthAuthenticated>());
      expect((notifier.state as AuthAuthenticated).user.firstName, 'Diego');
      verifyNever(() => mockRepo.faceChallenge(any()));
    });

    test('verify asks for a fresh challenge on retries', () async {
      when(() => mockRepo.faceChallenge(any()))
          .thenAnswer((_) async => challenge);
      stubVerify(() async => const User(id: '1', phone: phone));

      final notifier = FaceVerifyNotifier(mockRepo);
      await notifier.verify(
        phone: phone,
        challengeId: null,
        register: true,
        frontImage: front,
        turnImage: turn,
      );

      verify(() => mockRepo.faceChallenge(phone)).called(1);
      verify(
        () => mockRepo.faceVerify(
          phone: phone,
          challengeId: 'c-1',
          frontImage: front,
          turnImage: turn,
          register: true,
        ),
      ).called(1);
    });

    test('verify transitions to AuthError when the face does not match',
        () async {
      stubVerify(() async => throw Exception('El rostro no coincide'));

      final notifier = FaceVerifyNotifier(mockRepo);
      await notifier.verify(
        phone: phone,
        challengeId: 'c-1',
        register: false,
        frontImage: front,
        turnImage: turn,
      );

      expect(notifier.state, isA<AuthError>());
      expect((notifier.state as AuthError).message, contains('no coincide'));
    });
  });

  group('ProfileNotifier', () {
    test('completeProfile transitions to AuthAuthenticated', () async {
      final user = User(
        id: '1',
        phone: '+593991234567',
        firstName: 'Diego',
        lastName: 'Pozo',
        isProfileComplete: true,
      );
      when(() => mockRepo.completeProfile(
            firstName: any(named: 'firstName'),
            lastName: any(named: 'lastName'),
            email: any(named: 'email'),
          )).thenAnswer((_) async => user);

      final notifier = ProfileNotifier(mockRepo);
      await notifier.completeProfile(
        firstName: 'Diego',
        lastName: 'Pozo',
      );

      expect(notifier.state, isA<AuthAuthenticated>());
      expect(
          (notifier.state as AuthAuthenticated).user.isProfileComplete, true);
    });
  });
}
