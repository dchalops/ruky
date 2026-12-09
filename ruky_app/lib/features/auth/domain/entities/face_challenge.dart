/// Answer of `POST /api/v1/auth/face/challenge` (face sign-in, no SMS).
class FaceChallenge {
  const FaceChallenge({
    required this.phone,
    required this.challengeId,
    required this.accountExists,
    required this.faceEnrolled,
  });

  factory FaceChallenge.fromJson(String phone, Map<String, dynamic> json) =>
      FaceChallenge(
        phone: phone,
        challengeId: (json['challenge_id'] ?? json['challengeId']) as String,
        accountExists:
            (json['account_exists'] ?? json['accountExists']) as bool? ?? false,
        faceEnrolled:
            (json['face_enrolled'] ?? json['faceEnrolled']) as bool? ?? false,
      );

  final String phone;

  /// Single use: request a new one for every attempt after the first.
  final String challengeId;

  /// false → the passenger is new: the face capture creates the account.
  final bool accountExists;

  /// false → the face is saved now (first face sign-in).
  final bool faceEnrolled;
}
