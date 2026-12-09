import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/di/providers.dart';
import '../../data/datasources/notification_remote_datasource.dart';
import '../../domain/entities/app_notification.dart';

final notificationRemoteDatasourceProvider =
    Provider<NotificationRemoteDatasource>((ref) {
  return NotificationRemoteDatasource(ref.watch(dioProvider));
});

// ── Notification list ──

final notificationsProvider = StateNotifierProvider<NotificationsNotifier,
    NotificationsState>((ref) {
  return NotificationsNotifier(
    ref.watch(notificationRemoteDatasourceProvider),
    onUnreadCount: (count) =>
        ref.read(unreadNotificationCountProvider.notifier).state = count,
  );
});

class NotificationsState {
  const NotificationsState({
    this.notifications = const [],
    this.isLoading = false,
    this.hasMore = true,
    this.error,
    this.cursor,
  });

  final List<AppNotification> notifications;
  final bool isLoading;
  final bool hasMore;
  final String? error;
  final String? cursor;

  NotificationsState copyWith({
    List<AppNotification>? notifications,
    bool? isLoading,
    bool? hasMore,
    String? error,
    String? cursor,
  }) {
    return NotificationsState(
      notifications: notifications ?? this.notifications,
      isLoading: isLoading ?? this.isLoading,
      hasMore: hasMore ?? this.hasMore,
      error: error,
      cursor: cursor ?? this.cursor,
    );
  }
}

class NotificationsNotifier extends StateNotifier<NotificationsState> {
  NotificationsNotifier(this._remote, {this.onUnreadCount})
      : super(const NotificationsState()) {
    loadMore();
  }

  static const _pageSize = 20;

  final NotificationRemoteDatasource _remote;

  /// Publishes the server-side unread count (badge).
  final void Function(int count)? onUnreadCount;

  Future<void> loadMore() async {
    if (state.isLoading || !state.hasMore) return;
    state = state.copyWith(isLoading: true);

    try {
      final data = await _remote.getNotifications(
        limit: _pageSize,
        cursor: state.cursor,
      );
      final items = (data['data'] as List<dynamic>)
          .map((e) => AppNotification.fromJson(e as Map<String, dynamic>))
          .toList();
      final nextCursor = data['nextCursor'] as String?;
      state = state.copyWith(
        notifications: [...state.notifications, ...items],
        isLoading: false,
        hasMore: data['hasMore'] as bool? ?? nextCursor != null,
        cursor: nextCursor ?? state.cursor,
      );
      final unread = data['unreadCount'];
      if (unread is int) onUnreadCount?.call(unread);
    } on Exception catch (e) {
      state = state.copyWith(isLoading: false, error: e.toString());
    }
  }

  /// Refreshes only the badge counter (e.g. after a push arrives).
  Future<void> refreshUnreadCount() async {
    try {
      onUnreadCount?.call(await _remote.getUnreadCount());
    } on Exception catch (_) {
      // Badge is best-effort.
    }
  }

  Future<void> markAsRead(String id) async {
    await _remote.markAsRead(id);
    final wasUnread =
        state.notifications.any((n) => n.id == id && !n.isRead);
    state = state.copyWith(
      notifications: state.notifications.map((n) {
        if (n.id == id) {
          return AppNotification(
            id: n.id,
            title: n.title,
            body: n.body,
            channel: n.channel,
            isRead: true,
            route: n.route,
            imageUrl: n.imageUrl,
            createdAt: n.createdAt,
          );
        }
        return n;
      }).toList(),
    );
    if (wasUnread) await refreshUnreadCount();
  }

  Future<void> markAllAsRead() async {
    await _remote.markAllAsRead();
    onUnreadCount?.call(0);
    state = state.copyWith(
      notifications: state.notifications
          .map((n) => AppNotification(
                id: n.id,
                title: n.title,
                body: n.body,
                channel: n.channel,
                isRead: true,
                route: n.route,
                imageUrl: n.imageUrl,
                createdAt: n.createdAt,
              ))
          .toList(),
    );
  }

  Future<void> refresh() async {
    state = const NotificationsState();
    await loadMore();
  }
}

// ── Unread count (for badge) ──

final unreadNotificationCountProvider =
    StateProvider<int>((ref) => 0);

// ── Notification preferences ──

final notificationPreferencesProvider =
    FutureProvider.autoDispose<List<NotificationPreference>>((ref) async {
  final remote = ref.watch(notificationRemoteDatasourceProvider);
  final data = await remote.getPreferences();
  return data.map(NotificationPreference.fromJson).toList();
});
