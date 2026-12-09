import 'dart:async';

import 'package:geolocator/geolocator.dart';

class LocationService {
  Future<bool> requestPermission() async {
    final serviceEnabled = await Geolocator.isLocationServiceEnabled();
    if (!serviceEnabled) return false;

    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
      if (permission == LocationPermission.denied) return false;
    }

    if (permission == LocationPermission.deniedForever) return false;

    return true;
  }

  Future<bool> requestAlwaysPermission() async {
    final granted = await requestPermission();
    if (!granted) return false;

    final permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.always) return true;

    // Request "always" for background GPS
    final result = await Geolocator.requestPermission();
    return result == LocationPermission.always;
  }

  Future<Position> getCurrentPosition() async {
    // geolocator on this SDK: getCurrentPosition takes desiredAccuracy/timeLimit
    // (same API as background_gps_service.dart; see CLAUDE.md "Fixes Aplicados").
    return Geolocator.getCurrentPosition(
      desiredAccuracy: LocationAccuracy.high,
      timeLimit: const Duration(seconds: 10),
    );
  }

  Stream<Position> positionStream({int intervalMs = 5000}) {
    return Geolocator.getPositionStream(
      locationSettings: LocationSettings(
        accuracy: LocationAccuracy.high,
        distanceFilter: 10,
        timeLimit: Duration(milliseconds: intervalMs),
      ),
    );
  }
}
