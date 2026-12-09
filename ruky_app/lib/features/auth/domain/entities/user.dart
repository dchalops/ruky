import 'package:ruky_app/core/config/env.dart';

class User {
  const User({
    required this.id,
    required this.phone,
    this.firstName,
    this.lastName,
    this.email,
    this.avatarUrl,
    this.bloodType,
    this.birthday,
    this.isProfileComplete = false,
  });

  final String id;
  final String phone;
  final String? firstName;
  final String? lastName;
  final String? email;
  final String? avatarUrl;

  /// O+ O- A+ A- B+ B- AB+ AB- or null (profile, editable).
  final String? bloodType;

  /// Birthday without the year, "MM-DD" (e.g. "03-25"), or null.
  final String? birthday;
  final bool isProfileComplete;

  /// Accepts both user-service (camelCase) and auth-service (snake_case)
  /// payloads, e.g. the `user` object returned by POST /auth/face/verify.
  factory User.fromJson(Map<String, dynamic> json) {
    final firstName = _nonEmpty(json['firstName'] ?? json['first_name']);
    final lastName = _nonEmpty(json['lastName'] ?? json['last_name']);
    return User(
      id: json['id'] as String,
      phone: json['phone'] as String? ?? '',
      firstName: firstName,
      lastName: lastName,
      email: json['email'] as String?,
      avatarUrl: resolveApiUrl(
        (json['avatarUrl'] ?? json['avatar_url']) as String?,
      ),
      bloodType: _nonEmpty(json['bloodType'] ?? json['blood_type']),
      birthday: _nonEmpty(json['birthday']),
      isProfileComplete: json['isProfileComplete'] as bool? ??
          (firstName != null && lastName != null),
    );
  }

  static String? _nonEmpty(Object? value) {
    final s = value as String?;
    return (s == null || s.trim().isEmpty) ? null : s;
  }
}

/// user-service returns file URLs relative to the API gateway
/// (e.g. `/api/v1/users/avatars/x.jpg`); resolve them against [Env.apiBaseUrl].
String? resolveApiUrl(String? url) {
  if (url == null || url.isEmpty) return null;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  final base = Env.apiBaseUrl.endsWith('/')
      ? Env.apiBaseUrl.substring(0, Env.apiBaseUrl.length - 1)
      : Env.apiBaseUrl;
  return url.startsWith('/') ? '$base$url' : '$base/$url';
}
