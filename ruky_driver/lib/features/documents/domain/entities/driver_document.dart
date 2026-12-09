import '../../../auth_driver/domain/entities/driver.dart' show resolveApiUrl;

class DriverDocument {
  const DriverDocument({
    required this.id,
    required this.type,
    required this.status,
    this.fileUrl,
    this.rejectionReason,
    this.uploadedAt,
    this.expiresAt,
  });

  final String id;
  final String
      type; // LICENSE, ID_CARD, VEHICLE_REGISTRATION, INSURANCE, CRIMINAL_RECORD, PHOTO
  final String status; // PENDING, APPROVED, REJECTED, EXPIRED, NOT_UPLOADED
  final String? fileUrl;
  final String? rejectionReason;
  final DateTime? uploadedAt;
  final DateTime? expiresAt;

  /// Document types required for KYC (user-service REQUIRED_DRIVER_DOCUMENTS).
  static const requiredTypes = [
    'LICENSE',
    'ID_CARD',
    'VEHICLE_REGISTRATION',
    'INSURANCE',
    'CRIMINAL_RECORD',
    'PHOTO',
  ];

  bool get isApproved => status == 'APPROVED';
  bool get isPending => status == 'PENDING';
  bool get isRejected => status == 'REJECTED';
  bool get isExpired => status == 'EXPIRED';
  bool get isNotUploaded => status == 'NOT_UPLOADED';
  bool get needsAction => isRejected || isExpired || isNotUploaded;

  String get typeName => switch (type) {
        'LICENSE' => 'Licencia de conducir',
        'ID_CARD' => 'Cédula de identidad',
        'VEHICLE_REGISTRATION' => 'Matrícula vehicular',
        'INSURANCE' => 'Seguro vehicular',
        'CRIMINAL_RECORD' => 'Antecedentes penales',
        'PHOTO' => 'Foto de perfil',
        _ => type,
      };

  factory DriverDocument.fromJson(Map<String, dynamic> json) {
    return DriverDocument(
      id: json['id'] as String,
      type: json['type'] as String,
      status: json['status'] as String? ?? 'NOT_UPLOADED',
      fileUrl: resolveApiUrl(json['fileUrl'] as String?),
      rejectionReason: json['rejectionReason'] as String?,
      uploadedAt: json['uploadedAt'] != null
          ? DateTime.parse(json['uploadedAt'] as String)
          : null,
      expiresAt: json['expiresAt'] != null
          ? DateTime.parse(json['expiresAt'] as String)
          : null,
    );
  }
}
