/// Support ticket as served by rating-service (`/api/v1/support/tickets`).
class SupportTicket {
  const SupportTicket({
    required this.id,
    required this.subject,
    required this.status,
    required this.priority,
    required this.createdAt,
    required this.updatedAt,
    this.category,
    this.bookingId,
    this.messageCount = 0,
    this.lastMessageAt,
    this.messages = const [],
  });

  final String id;
  final String subject;

  /// OPEN | IN_REVIEW | CLOSED
  final String status;

  /// LOW | MEDIUM | HIGH | URGENT
  final String priority;
  final String? category;
  final String? bookingId;
  final int messageCount;
  final DateTime createdAt;
  final DateTime updatedAt;
  final DateTime? lastMessageAt;

  /// Only present on the detail response.
  final List<SupportMessage> messages;

  bool get isClosed => status == 'CLOSED';

  String get statusLabel => switch (status) {
        'OPEN' => 'Abierto',
        'IN_REVIEW' => 'En revisión',
        'CLOSED' => 'Cerrado',
        _ => status,
      };

  factory SupportTicket.fromJson(Map<String, dynamic> json) {
    return SupportTicket(
      id: json['id'] as String,
      subject: json['subject'] as String,
      status: json['status'] as String? ?? 'OPEN',
      priority: json['priority'] as String? ?? 'MEDIUM',
      category: json['category'] as String?,
      bookingId: json['bookingId'] as String?,
      messageCount: (json['messageCount'] as num?)?.toInt() ?? 0,
      createdAt: DateTime.parse(json['createdAt'] as String),
      updatedAt: DateTime.parse(json['updatedAt'] as String),
      lastMessageAt: json['lastMessageAt'] != null
          ? DateTime.parse(json['lastMessageAt'] as String)
          : null,
      messages: (json['messages'] as List<dynamic>?)
              ?.map((e) => SupportMessage.fromJson(e as Map<String, dynamic>))
              .toList() ??
          const [],
    );
  }
}

class SupportMessage {
  const SupportMessage({
    required this.id,
    required this.ticketId,
    required this.senderId,
    required this.senderName,
    required this.senderRole,
    required this.content,
    required this.createdAt,
  });

  final String id;
  final String ticketId;
  final String senderId;
  final String senderName;

  /// USER (the customer) | ADMIN (support staff)
  final String senderRole;
  final String content;
  final DateTime createdAt;

  bool get isFromStaff => senderRole == 'ADMIN';

  factory SupportMessage.fromJson(Map<String, dynamic> json) {
    return SupportMessage(
      id: json['id'] as String,
      ticketId: json['ticketId'] as String,
      senderId: json['senderId'] as String,
      senderName: json['senderName'] as String? ?? '',
      senderRole: json['senderRole'] as String? ?? 'USER',
      content: json['content'] as String,
      createdAt: DateTime.parse(json['createdAt'] as String),
    );
  }
}
