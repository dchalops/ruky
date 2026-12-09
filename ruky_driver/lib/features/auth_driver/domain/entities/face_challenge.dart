/// Answer of `POST /api/v1/auth/face/challenge` (face sign-in, no SMS).
class FaceChallenge {
  const FaceChallenge({
    required this.phone,
    required this.challengeId,
    required this.accountExists,
    required this.faceEnrolled,
    this.isDriver = true,
    this.register = false,
  });

  factory FaceChallenge.fromJson(String phone, Map<String, dynamic> json) {
    final exists =
        (json['account_exists'] ?? json['accountExists']) as bool? ?? false;
    return FaceChallenge(
      phone: phone,
      challengeId: (json['challenge_id'] ?? json['challengeId']) as String,
      accountExists: exists,
      faceEnrolled:
          (json['face_enrolled'] ?? json['faceEnrolled']) as bool? ?? false,
      // Older servers do not send it: an existing account was a driver.
      isDriver: (json['is_driver'] ?? json['isDriver']) as bool? ?? exists,
    );
  }

  /// Same challenge, signing up as driver (new phone or passenger account).
  FaceChallenge asRegistration() => FaceChallenge(
        phone: phone,
        challengeId: challengeId,
        accountExists: accountExists,
        faceEnrolled: faceEnrolled,
        isDriver: isDriver,
        register: true,
      );

  final String phone;

  /// Single use: request a new one for every attempt after the first.
  final String challengeId;

  /// false → the phone has no account yet.
  final bool accountExists;

  /// The account can already use the driver app. false → offer to register
  /// as driver (a passenger keeps using the passenger app with the same face).
  final bool isDriver;

  /// Sign up as driver in this verification (KYC pending afterwards).
  final bool register;

  /// false → the face is saved now (first face sign-in).
  final bool faceEnrolled;
}
