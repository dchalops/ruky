/// Lenient JSON helpers for dispatch-service payloads.
///
/// dispatch-service serialises some money values as decimal strings ("7.40")
/// and others as numbers, so numeric fields accept both.
library;

double? parseDouble(Object? value) {
  if (value == null) return null;
  if (value is num) return value.toDouble();
  if (value is String) return double.tryParse(value);
  return null;
}

int? parseInt(Object? value) {
  if (value == null) return null;
  if (value is int) return value;
  if (value is num) return value.round();
  if (value is String)
    return int.tryParse(value) ?? double.tryParse(value)?.round();
  return null;
}

DateTime? parseDateTime(Object? value) {
  if (value is String && value.isNotEmpty) return DateTime.tryParse(value);
  return null;
}

String? parseString(Object? value) {
  if (value == null) return null;
  final s = value.toString();
  return s.isEmpty ? null : s;
}
