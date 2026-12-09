import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../domain/entities/driver_document.dart';

// Documents list
final documentsProvider =
    FutureProvider.autoDispose<List<DriverDocument>>((ref) async {
  final datasource = ref.watch(documentsDatasourceProvider);
  return datasource.getDocuments();
});

/// Document types Ruky requires for approval (user-service
/// `GET /drivers/me/kyc` → requiredDocuments, set in the panel); the rest are
/// optional. Falls back to every type when the server does not answer.
final requiredDocumentTypesProvider =
    FutureProvider.autoDispose<List<String>>((ref) async {
  try {
    final res = await ref
        .watch(dioProvider)
        .get<Map<String, dynamic>>('/api/v1/drivers/me/kyc');
    final list = (res.data?['requiredDocuments'] as List?) ?? const [];
    return [
      for (final d in list.whereType<Map<String, dynamic>>())
        if (d['type'] is String) d['type'] as String,
    ];
  } on Object {
    return DriverDocument.requiredTypes;
  }
});

// Upload state
final uploadDocumentProvider =
    StateNotifierProvider.autoDispose<UploadDocumentNotifier, AsyncValue<void>>(
        (ref) {
  return UploadDocumentNotifier(ref);
});

class UploadDocumentNotifier extends StateNotifier<AsyncValue<void>> {
  UploadDocumentNotifier(this._ref) : super(const AsyncValue.data(null));

  final Ref _ref;

  Future<bool> upload({
    required String type,
    required String filePath,
  }) async {
    state = const AsyncValue.loading();
    try {
      final datasource = _ref.read(documentsDatasourceProvider);
      await datasource.uploadDocument(type: type, filePath: filePath);
      state = const AsyncValue.data(null);
      _ref.invalidate(documentsProvider);
      return true;
    } on Exception catch (e, st) {
      state = AsyncValue.error(e, st);
      return false;
    }
  }
}
