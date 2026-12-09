import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/widgets/empty_state.dart';
import '../providers/notification_provider.dart';

class NotificationsListPage extends ConsumerStatefulWidget {
  const NotificationsListPage({super.key});

  @override
  ConsumerState<NotificationsListPage> createState() =>
      _NotificationsListPageState();
}

class _NotificationsListPageState
    extends ConsumerState<NotificationsListPage> {
  final _scrollController = ScrollController();

  @override
  void initState() {
    super.initState();
    _scrollController.addListener(_onScroll);
  }

  @override
  void dispose() {
    _scrollController.dispose();
    super.dispose();
  }

  void _onScroll() {
    if (_scrollController.position.pixels >=
        _scrollController.position.maxScrollExtent - 200) {
      ref.read(notificationsProvider.notifier).loadMore();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final state = ref.watch(notificationsProvider);
    final unreadCount = ref.watch(unreadNotificationCountProvider);

    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            Text(l10n.notifications),
            if (unreadCount > 0) ...[
              const SizedBox(width: 8),
              Badge(
                label: Text('$unreadCount'),
                child: const SizedBox.shrink(),
              ),
            ],
          ],
        ),
        actions: [
          if (state.notifications.any((n) => !n.isRead))
            TextButton(
              onPressed: () =>
                  ref.read(notificationsProvider.notifier).markAllAsRead(),
              child: const Text('Marcar todas'),
            ),
        ],
      ),
      body: _buildBody(state),
    );
  }

  Widget _buildBody(NotificationsState state) {
    if (state.notifications.isEmpty && state.isLoading) {
      return const Center(child: CircularProgressIndicator());
    }

    if (state.notifications.isEmpty) {
      return EmptyState.variant(EmptyVariant.emptyNotifications);
    }

    return RefreshIndicator(
      onRefresh: () => ref.read(notificationsProvider.notifier).refresh(),
      child: ListView.builder(
        controller: _scrollController,
        itemCount: state.notifications.length + (state.hasMore ? 1 : 0),
        itemBuilder: (context, index) {
          if (index >= state.notifications.length) {
            return const Center(
              child: Padding(
                padding: EdgeInsets.all(16),
                child: CircularProgressIndicator(),
              ),
            );
          }

          final notification = state.notifications[index];
          return Dismissible(
            key: ValueKey(notification.id),
            direction: DismissDirection.startToEnd,
            background: Container(
              alignment: Alignment.centerLeft,
              padding: const EdgeInsets.only(left: 20),
              color: AppColors.info,
              child: const Icon(Icons.done, color: AppColors.white),
            ),
            // Swipe marks as read but keeps the item in the list, so the
            // Dismissible must not actually be dismissed.
            confirmDismiss: (_) async {
              if (!notification.isRead) {
                await ref
                    .read(notificationsProvider.notifier)
                    .markAsRead(notification.id);
              }
              return false;
            },
            child: ListTile(
              leading: CircleAvatar(
                backgroundColor: notification.isRead
                    ? AppColors.grey200
                    : AppColors.primary.withValues(alpha: 0.1),
                child: Icon(
                  _notificationIcon(notification.channel),
                  color: notification.isRead
                      ? AppColors.grey500
                      : AppColors.primary,
                  size: 20,
                ),
              ),
              title: Text(
                notification.title,
                style: notification.isRead
                    ? AppTextStyles.bodyMedium
                    : AppTextStyles.titleMedium,
              ),
              subtitle: Text(
                notification.body,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: AppTextStyles.bodySmall,
              ),
              trailing: notification.createdAt != null
                  ? Text(
                      _formatTime(notification.createdAt!),
                      style: AppTextStyles.labelSmall
                          .copyWith(color: AppColors.grey500),
                    )
                  : null,
              onTap: () {
                if (!notification.isRead) {
                  ref
                      .read(notificationsProvider.notifier)
                      .markAsRead(notification.id);
                }
                if (notification.route != null) {
                  context.push(notification.route!);
                }
              },
            ),
          );
        },
      ),
    );
  }

  IconData _notificationIcon(String channel) {
    switch (channel) {
      case 'PUSH':
        return Icons.notifications;
      case 'SMS':
        return Icons.sms;
      case 'EMAIL':
        return Icons.email;
      default:
        return Icons.inbox;
    }
  }

  String _formatTime(DateTime dt) {
    final now = DateTime.now();
    final diff = now.difference(dt);
    if (diff.inMinutes < 60) return '${diff.inMinutes}m';
    if (diff.inHours < 24) return '${diff.inHours}h';
    if (diff.inDays < 7) return '${diff.inDays}d';
    return DateFormat('dd/MM').format(dt);
  }
}
