import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../shared/widgets/error_state.dart';
import '../../domain/entities/app_notification.dart';
import '../providers/notification_provider.dart';

class NotificationPreferencesPage extends ConsumerWidget {
  const NotificationPreferencesPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final prefsAsync = ref.watch(notificationPreferencesProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('Preferencias de notificacion')),
      body: prefsAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorState(
          message: e.toString(),
          onRetry: () => ref.invalidate(notificationPreferencesProvider),
        ),
        data: (prefs) {
          // Group by category
          final categories = <String, List<NotificationPreference>>{};
          for (final p in prefs) {
            categories.putIfAbsent(p.category, () => []).add(p);
          }

          return ListView(
            padding: const EdgeInsets.all(16),
            children: categories.entries.map((entry) {
              final category = entry.key;
              final items = entry.value;
              final isLocked = items.any((p) => p.isLocked);

              return Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Text(
                        _categoryLabel(category),
                        style: AppTextStyles.titleMedium,
                      ),
                      if (isLocked) ...[
                        const SizedBox(width: 8),
                        Icon(Icons.lock, size: 16, color: AppColors.grey500),
                      ],
                    ],
                  ),
                  if (isLocked)
                    Padding(
                      padding: const EdgeInsets.only(top: 4, bottom: 8),
                      child: Text(
                        'Las notificaciones ${_categoryLabel(category).toLowerCase()} son obligatorias por seguridad.',
                        style: AppTextStyles.bodySmall
                            .copyWith(color: AppColors.grey500),
                      ),
                    ),
                  if (category == 'MARKETING')
                    Padding(
                      padding: const EdgeInsets.only(top: 4, bottom: 8),
                      child: Text(
                        'Recibe ofertas exclusivas y descuentos.',
                        style: AppTextStyles.bodySmall
                            .copyWith(color: AppColors.grey500),
                      ),
                    ),
                  ...items.map((pref) => SwitchListTile(
                        title: Text(_channelLabel(pref.channel)),
                        value: pref.enabled,
                        onChanged: pref.isLocked
                            ? null
                            : (value) async {
                                try {
                                  await ref
                                      .read(
                                          notificationRemoteDatasourceProvider)
                                      .updatePreference(
                                        category: pref.category,
                                        channel: pref.channel,
                                        enabled: value,
                                      );
                                } on Exception catch (_) {
                                  if (context.mounted) {
                                    ScaffoldMessenger.of(context).showSnackBar(
                                      const SnackBar(
                                        content: Text(
                                            'No se pudo guardar la preferencia'),
                                      ),
                                    );
                                  }
                                }
                                ref.invalidate(
                                    notificationPreferencesProvider);
                              },
                      )),
                  const Divider(height: 24),
                ],
              );
            }).toList(),
          );
        },
      ),
    );
  }

  String _categoryLabel(String category) {
    switch (category) {
      case 'TRANSACTIONAL':
        return 'Transaccionales';
      case 'SECURITY':
        return 'Seguridad';
      case 'MARKETING':
        return 'Marketing';
      case 'REMINDER':
        return 'Recordatorios';
      default:
        return category;
    }
  }

  String _channelLabel(String channel) {
    switch (channel) {
      case 'PUSH':
        return 'Push';
      case 'SMS':
        return 'SMS';
      case 'EMAIL':
        return 'Email';
      case 'IN_APP':
        return 'En la app';
      default:
        return channel;
    }
  }
}
