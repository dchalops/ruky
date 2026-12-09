import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../../core/network/dio_client.dart';
import '../../core/storage/secure_storage.dart';

// Re-export dispatch providers so they are accessible from the DI barrel.
export '../../features/private_ride/presentation/providers/dispatch_provider.dart'
    show dispatchDatasourceProvider, dispatchStateProvider;

final secureStorageProvider = Provider<FlutterSecureStorage>((ref) {
  return const FlutterSecureStorage(
    aOptions: AndroidOptions(encryptedSharedPreferences: true),
  );
});

final tokenStorageProvider = Provider<TokenStorage>((ref) {
  return TokenStorage(ref.watch(secureStorageProvider));
});

final dioProvider = Provider<Dio>((ref) {
  return createDioClient(ref.watch(secureStorageProvider));
});
