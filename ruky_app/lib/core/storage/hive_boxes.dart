import 'package:hive_flutter/hive_flutter.dart';

class HiveBoxes {
  const HiveBoxes._();

  static Box<String> get routesCache => Hive.box<String>('routes_cache');
  static Box<String> get profileCache => Hive.box<String>('profile_cache');
  static Box<String> get preferences => Hive.box<String>('preferences');
}
