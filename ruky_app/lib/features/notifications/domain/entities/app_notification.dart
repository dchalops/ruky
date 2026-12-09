class AppNotification {
  const AppNotification({
    required this.id,
    required this.title,
    required this.body,
    required this.channel,
    required this.isRead,
    this.route,
    this.imageUrl,
    this.createdAt,
  });

  final String id;
  final String title;
  final String body;
  final String channel;
  final bool isRead;
  final String? route;
  final String? imageUrl;
  final DateTime? createdAt;

  factory AppNotification.fromJson(Map<String, dynamic> json) {
    return AppNotification(
      id: json['id'] as String,
      title: json['title'] as String,
      body: json['body'] as String,
      channel: json['channel'] as String? ?? 'IN_APP',
      isRead: json['isRead'] as bool? ?? false,
      route: json['route'] as String?,
      imageUrl: json['imageUrl'] as String?,
      createdAt: json['createdAt'] != null
          ? DateTime.parse(json['createdAt'] as String)
          : null,
    );
  }
}

class NotificationPreference {
  const NotificationPreference({
    required this.category,
    required this.channel,
    required this.enabled,
    required this.isLocked,
  });

  final String category;
  final String channel;
  final bool enabled;
  final bool isLocked;

  factory NotificationPreference.fromJson(Map<String, dynamic> json) {
    return NotificationPreference(
      category: json['category'] as String,
      channel: json['channel'] as String,
      enabled: json['enabled'] as bool? ?? true,
      isLocked: json['isLocked'] as bool? ?? false,
    );
  }
}
