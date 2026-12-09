class Vehicle {
  const Vehicle({
    required this.id,
    required this.plate,
    required this.model,
    required this.year,
    required this.color,
    required this.categoryId,
    required this.categoryName,
    this.capacity,
    this.status,
  });

  final String id;
  final String plate;
  final String model;
  final int year;
  final String color;
  final String categoryId;
  final String categoryName;
  final int? capacity;

  /// ACTIVE | MAINTENANCE | PENDING_REVIEW (registered by the driver) …
  final String? status;
  bool get isPendingReview => status == 'PENDING_REVIEW';

  factory Vehicle.fromJson(Map<String, dynamic> json) {
    return Vehicle(
      id: json['id'] as String,
      plate: json['plate'] as String,
      model: json['model'] as String? ?? '',
      year: (json['year'] as num?)?.toInt() ?? 0,
      color: json['color'] as String? ?? '',
      categoryId: json['categoryId'] as String? ?? '',
      categoryName: json['categoryName'] as String? ?? '',
      capacity: (json['capacity'] as num?)?.toInt(),
      status: json['status'] as String?,
    );
  }
}
