import 'package:hive_flutter/hive_flutter.dart';

class HiveBoxes {
  HiveBoxes._();

  static const _driverProfile = 'driver_profile_cache';
  static const _trips = 'trips_cache';
  static const _preferences = 'driver_preferences';

  static Future<void> init() async {
    await Hive.openBox(_driverProfile);
    await Hive.openBox(_trips);
    await Hive.openBox(_preferences);
  }

  static Box get driverProfile => Hive.box(_driverProfile);
  static Box get trips => Hive.box(_trips);
  static Box get preferences => Hive.box(_preferences);
}
