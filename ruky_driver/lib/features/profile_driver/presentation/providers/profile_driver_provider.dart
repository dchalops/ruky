import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../../auth_driver/domain/entities/driver.dart';
import '../../domain/entities/vehicle.dart';

// Driver profile
final driverProfileProvider = FutureProvider.autoDispose<Driver>((ref) async {
  final datasource = ref.watch(profileDriverDatasourceProvider);
  return datasource.getProfile();
});

// Vehicle info
final vehicleProvider = FutureProvider.autoDispose<Vehicle>((ref) async {
  final datasource = ref.watch(profileDriverDatasourceProvider);
  return datasource.getVehicle();
});
