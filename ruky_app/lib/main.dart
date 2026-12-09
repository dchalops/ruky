import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:hive_flutter/hive_flutter.dart';

import 'app/app.dart';
import 'core/network/trusted_roots.dart';
import 'core/config/server_config.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  trustLetsEncryptRoots(); // Android 7.0 lacks the Let's Encrypt root

  await SystemChrome.setPreferredOrientations([
    DeviceOrientation.portraitUp,
  ]);

  try {
    await Firebase.initializeApp();
  } catch (e) {
    debugPrint('Firebase init failed (dev mode): $e');
  }

  await ServerConfig.load();

  await Hive.initFlutter();

  // Open Hive boxes
  await Hive.openBox<String>('routes_cache');
  await Hive.openBox<String>('profile_cache');
  await Hive.openBox<String>('preferences');

  runApp(const ProviderScope(child: RukyApp()));
}
