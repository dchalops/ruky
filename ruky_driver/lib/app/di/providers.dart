import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../../core/network/dio_client.dart';
import '../../core/storage/secure_storage.dart';
import '../../features/auth_driver/data/datasources/auth_driver_remote_datasource.dart';
import '../../features/documents/data/datasources/documents_remote_datasource.dart';
import '../../features/earnings/data/datasources/earnings_remote_datasource.dart';
import '../../features/home_driver/data/datasources/home_driver_remote_datasource.dart';
import '../../features/private_ride_driver/data/datasources/dispatch_driver_datasource.dart';
import '../../features/profile_driver/data/datasources/profile_driver_remote_datasource.dart';
import '../../features/trip_execution/data/datasources/trip_execution_remote_datasource.dart';

// Storage
final secureStorageProvider = Provider<FlutterSecureStorage>(
  (_) => const FlutterSecureStorage(),
);

final tokenStorageProvider = Provider<TokenStorage>(
  (ref) => TokenStorage(ref.watch(secureStorageProvider)),
);

// Network
final dioProvider = Provider<Dio>(
  (ref) => createDioClient(ref.watch(tokenStorageProvider)),
);

// Datasources
final authDriverDatasourceProvider = Provider<AuthDriverRemoteDatasource>(
  (ref) => AuthDriverRemoteDatasource(ref.watch(dioProvider)),
);

final homeDriverDatasourceProvider = Provider<HomeDriverRemoteDatasource>(
  (ref) => HomeDriverRemoteDatasource(ref.watch(dioProvider)),
);

final tripExecutionDatasourceProvider = Provider<TripExecutionRemoteDatasource>(
  (ref) => TripExecutionRemoteDatasource(ref.watch(dioProvider)),
);

final earningsDatasourceProvider = Provider<EarningsRemoteDatasource>(
  (ref) => EarningsRemoteDatasource(ref.watch(dioProvider)),
);

final documentsDatasourceProvider = Provider<DocumentsRemoteDatasource>(
  (ref) => DocumentsRemoteDatasource(ref.watch(dioProvider)),
);

final profileDriverDatasourceProvider = Provider<ProfileDriverRemoteDatasource>(
  (ref) => ProfileDriverRemoteDatasource(ref.watch(dioProvider)),
);

// Private ride dispatch datasource
final dispatchDriverDatasourceProvider = Provider<DispatchDriverDatasource>(
  (ref) => DispatchDriverDatasource(ref.watch(dioProvider)),
);
