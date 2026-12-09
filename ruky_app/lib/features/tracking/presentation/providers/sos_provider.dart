import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';

import '../../../../app/di/providers.dart';
import '../../../../shared/services/location_service.dart';
import '../../data/datasources/sos_remote_datasource.dart';

final sosDatasourceProvider = Provider<SosRemoteDatasource>((ref) {
  return SosRemoteDatasource(ref.watch(dioProvider));
});

/// Emergency number in Ecuador (ECU 911).
const emergencyPhoneNumber = '911';

/// Triggers an SOS for the given booking, attaching the current position when it
/// can be obtained quickly. Returns true when the backend accepted the alert.
final triggerSosProvider =
    Provider<Future<bool> Function(String bookingId)>((ref) {
  return (bookingId) async {
    Position? position;
    try {
      // Never let a slow GPS fix delay the alert for long.
      position = await ref
          .read(locationServiceProvider)
          .getCurrentPosition()
          .timeout(const Duration(seconds: 5));
    } on Exception catch (_) {
      position = null;
    }

    try {
      await ref.read(sosDatasourceProvider).triggerSos(
            bookingId: bookingId,
            lat: position?.latitude,
            lng: position?.longitude,
          );
      return true;
    } on Exception catch (_) {
      return false;
    }
  };
});
