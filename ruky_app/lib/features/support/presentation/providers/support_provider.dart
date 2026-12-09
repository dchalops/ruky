import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../../../core/network/api_exception.dart';
import '../../data/datasources/support_remote_datasource.dart';
import '../../domain/entities/support_ticket.dart';

final supportRemoteDatasourceProvider =
    Provider<SupportRemoteDatasource>((ref) {
  return SupportRemoteDatasource(ref.watch(dioProvider));
});

final myTicketsProvider =
    FutureProvider.autoDispose<List<SupportTicket>>((ref) async {
  return ref.watch(supportRemoteDatasourceProvider).getMyTickets();
});

final ticketDetailProvider = FutureProvider.autoDispose
    .family<SupportTicket, String>((ref, ticketId) async {
  return ref.watch(supportRemoteDatasourceProvider).getTicket(ticketId);
});

/// User-facing message for an API error (falls back to a generic text).
String supportErrorMessage(Object error) {
  if (error is DioException && error.error is AppException) {
    return (error.error! as AppException).message;
  }
  if (error is AppException) return error.message;
  return 'Ocurrió un error. Intenta nuevamente.';
}
