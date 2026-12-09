import '../../../../core/config/env.dart';

class Driver {
  const Driver({
    required this.id,
    required this.phone,
    required this.firstName,
    required this.lastName,
    this.email,
    this.avatarUrl,
    required this.role,
    required this.kycStatus,
    this.rating,
    this.totalTrips,
    this.vehiclePlate,
    this.vehicleModel,
    this.categoryId,
    this.categoryName,
    this.accessEnabled = true,
    this.accessReason,
    this.accessMessage,
    this.subscriptionPaidThrough,
    this.monthlyFee,
    this.bloodType,
    this.birthday,
  });

  final String id;
  final String phone;
  final String firstName;
  final String lastName;
  final String? email;
  final String? avatarUrl;
  final String role;
  final String kycStatus; // PENDING, APPROVED, REJECTED
  final double? rating;
  final int? totalTrips;
  final String? vehiclePlate;
  final String? vehicleModel;
  final String? categoryId;
  final String? categoryName;

  /// Driver app access (monthly subscription + administrative block).
  final bool accessEnabled;

  /// SUBSCRIPTION_UNPAID | PAYMENT_PENDING | ADMINISTRATIVE | OTHER
  final String? accessReason;

  /// Message to show (written by the admin for blocks).
  final String? accessMessage;

  /// Last paid month "YYYY-MM".
  final String? subscriptionPaidThrough;
  final double? monthlyFee;

  /// O+ O- A+ A- B+ B- AB+ AB- or null (Perfil → Emergencia).
  final String? bloodType;

  /// Birthday without the year, "MM-DD" (e.g. "03-25"), or null.
  final String? birthday;

  String get fullName => '$firstName $lastName';
  bool get isApproved => kycStatus == 'APPROVED';
  bool get isPending => kycStatus == 'PENDING';
  bool get isRejected => kycStatus == 'REJECTED';

  factory Driver.fromJson(Map<String, dynamic> json) {
    return Driver(
      id: json['id'] as String,
      phone: json['phone'] as String? ?? '',
      firstName: (json['firstName'] ?? json['first_name']) as String? ?? '',
      lastName: (json['lastName'] ?? json['last_name']) as String? ?? '',
      email: json['email'] as String?,
      avatarUrl: resolveApiUrl(
        (json['avatarUrl'] ?? json['avatar_url']) as String?,
      ),
      role: json['role'] as String? ?? 'DRIVER',
      kycStatus: json['kycStatus'] as String? ?? 'PENDING',
      rating: (json['rating'] as num?)?.toDouble(),
      totalTrips: (json['totalTrips'] as num?)?.toInt(),
      vehiclePlate: json['vehiclePlate'] as String?,
      vehicleModel: json['vehicleModel'] as String?,
      categoryId: json['categoryId'] as String?,
      categoryName: json['categoryName'] as String?,
      accessEnabled:
          (json['access'] as Map<String, dynamic>?)?['enabled'] as bool? ??
              true,
      accessReason:
          (json['access'] as Map<String, dynamic>?)?['reason'] as String?,
      accessMessage:
          (json['access'] as Map<String, dynamic>?)?['message'] as String?,
      subscriptionPaidThrough: json['subscriptionPaidThrough'] as String?,
      monthlyFee: (json['monthlyFee'] as num?)?.toDouble(),
      bloodType: (json['bloodType'] as String?)?.isNotEmpty == true
          ? json['bloodType'] as String
          : null,
      birthday: (json['birthday'] as String?)?.isNotEmpty == true
          ? json['birthday'] as String
          : null,
    );
  }
}

/// user-service returns file URLs relative to the API gateway
/// (e.g. `/api/v1/users/avatars/x.jpg`); resolve them against [Env.apiBaseUrl].
String? resolveApiUrl(String? url) {
  if (url == null || url.isEmpty) return null;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  final base = Env.apiBaseUrl;
  final trimmed =
      base.endsWith('/') ? base.substring(0, base.length - 1) : base;
  return url.startsWith('/') ? '$trimmed$url' : '$trimmed/$url';
}
