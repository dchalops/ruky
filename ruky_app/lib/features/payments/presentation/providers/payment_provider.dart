import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../data/datasources/payment_remote_datasource.dart';
import '../../domain/entities/payment_method.dart';

final paymentRemoteDatasourceProvider =
    Provider<PaymentRemoteDatasource>((ref) {
  return PaymentRemoteDatasource(ref.watch(dioProvider));
});

// ── Payment methods ──

final paymentMethodsProvider =
    FutureProvider.autoDispose<List<PaymentMethod>>((ref) async {
  final remote = ref.watch(paymentRemoteDatasourceProvider);
  final data = await remote.getPaymentMethods();
  return data.map(PaymentMethod.fromJson).toList();
});

// ── Emergency contacts ──

final emergencyContactsProvider =
    FutureProvider.autoDispose<List<EmergencyContact>>((ref) async {
  final remote = ref.watch(profileRemoteDatasourceProvider);
  final data = await remote.getEmergencyContacts();
  return data.map(EmergencyContact.fromJson).toList();
});

// ── Favorite locations ──

final favoriteLocationsProvider =
    FutureProvider.autoDispose<List<FavoriteLocation>>((ref) async {
  final remote = ref.watch(profileRemoteDatasourceProvider);
  final data = await remote.getFavoriteLocations();
  return data.map(FavoriteLocation.fromJson).toList();
});

// Re-export profile remote for convenience
final profileRemoteDatasourceProvider = Provider((ref) {
  return _ProfileRemoteProxy(ref.watch(dioProvider));
});

class _ProfileRemoteProxy {
  const _ProfileRemoteProxy(this._dio);
  final dynamic _dio;

  Future<List<Map<String, dynamic>>> getEmergencyContacts() async {
    final response = await (_dio as dynamic).get('/api/v1/users/me/emergency-contacts');
    return ((response.data as Map<String, dynamic>)['data'] as List<dynamic>)
        .cast<Map<String, dynamic>>();
  }

  Future<List<Map<String, dynamic>>> getFavoriteLocations() async {
    final response = await (_dio as dynamic).get('/api/v1/users/me/favorites');
    return ((response.data as Map<String, dynamic>)['data'] as List<dynamic>)
        .cast<Map<String, dynamic>>();
  }
}
