/// Passenger app: the vehicle plate is never shown in full, only its first
/// and last character ("PBA-1234" → "P••-•••4"); separators are kept so it
/// still reads like a plate. Idempotent (a masked plate stays the same).
String? maskPlate(String? plate) {
  if (plate == null) return null;
  final p = plate.trim();
  final alnum = RegExp('[A-Za-z0-9]');
  final chars = p.split('');
  final positions = [
    for (var i = 0; i < chars.length; i++)
      if (alnum.hasMatch(chars[i])) i,
  ];
  if (positions.length <= 2) return p;
  return [
    for (var i = 0; i < chars.length; i++)
      i == positions.first || i == positions.last || !alnum.hasMatch(chars[i])
          ? chars[i]
          : '•',
  ].join();
}
