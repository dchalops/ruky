import 'package:dio/dio.dart';

import '../../domain/entities/support_ticket.dart';

/// Support tickets API (rating-service, routed by Kong under `/api/v1/support`).
class SupportRemoteDatasource {
  const SupportRemoteDatasource(this._dio);

  final Dio _dio;

  static const _base = '/api/v1/support/tickets';

  /// Creates a ticket; `body` becomes the first message of the conversation.
  Future<SupportTicket> createTicket({
    required String subject,
    String? body,
    String? category,
    String? bookingId,
  }) async {
    final response = await _dio.post<Map<String, dynamic>>(
      _base,
      data: {
        'subject': subject,
        if (body != null && body.isNotEmpty) 'body': body,
        if (category != null) 'category': category,
        if (bookingId != null) 'bookingId': bookingId,
      },
    );
    return SupportTicket.fromJson(response.data!);
  }

  /// Caller's tickets, newest first. Response: `{data,total,page,limit,totalPages}`.
  Future<List<SupportTicket>> getMyTickets({int page = 1, int limit = 50}) async {
    final response = await _dio.get<Map<String, dynamic>>(
      _base,
      queryParameters: {'page': page, 'limit': limit},
    );
    final data = response.data!['data'] as List<dynamic>;
    return data
        .map((e) => SupportTicket.fromJson(e as Map<String, dynamic>))
        .toList();
  }

  /// Ticket detail including its messages.
  Future<SupportTicket> getTicket(String id) async {
    final response = await _dio.get<Map<String, dynamic>>('$_base/$id');
    return SupportTicket.fromJson(response.data!);
  }

  Future<SupportMessage> addMessage(String ticketId, String content) async {
    final response = await _dio.post<Map<String, dynamic>>(
      '$_base/$ticketId/messages',
      data: {'content': content},
    );
    return SupportMessage.fromJson(response.data!);
  }
}
