// Replaces the stale `flutter create` counter test (it referenced a
// non-existent `MyApp`). Covers the pure helpers of the shared map widget.

import 'package:flutter_test/flutter_test.dart';

import 'package:ruky_driver/shared/widgets/map_widget.dart';

void main() {
  test('MapPolyline.fromLatLngs keeps the stop order', () {
    final polyline = MapPolyline.fromLatLngs(const [
      (-0.18, -78.46),
      (-0.20, -78.50),
    ]);

    expect(polyline.points, const [
      LatLng(-0.18, -78.46),
      LatLng(-0.20, -78.50),
    ]);
  });

  test('MapWidget2 shows the device position by default', () {
    const map = MapWidget2();

    expect(map.showMyLocation, isTrue);
    expect(map.centerOnMyLocation, isTrue);
    expect(map.initialLat, -0.1807);
    expect(map.initialLng, -78.4678);
  });
}
