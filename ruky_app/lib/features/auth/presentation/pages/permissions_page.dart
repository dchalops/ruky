import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/services/location_service.dart';
import '../../../../shared/services/push_notification_service.dart';
import '../../../../shared/widgets/app_button.dart';

class PermissionsPage extends ConsumerStatefulWidget {
  const PermissionsPage({super.key});

  @override
  ConsumerState<PermissionsPage> createState() => _PermissionsPageState();
}

class _PermissionsPageState extends ConsumerState<PermissionsPage> {
  bool _locationGranted = false;
  bool _notificationGranted = false;

  Future<void> _requestLocation() async {
    var granted = false;
    try {
      granted = await ref.read(locationServiceProvider).requestPermission();
    } on Object {
      granted = false;
    }
    if (!mounted) return;
    setState(() => _locationGranted = granted);
    if (!granted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Activa la ubicación del teléfono y permite el acceso a Ruky '
            '(también puedes hacerlo después).',
          ),
        ),
      );
    }
  }

  Future<void> _requestNotifications() async {
    try {
      await ref.read(pushNotificationServiceProvider).initialize();
    } on Object {
      // Push is optional: continue without it.
    }
    if (mounted) setState(() => _notificationGranted = true);
  }

  void _continue() {
    context.go('/login');
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;

    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const SizedBox(height: 40),
              Text(l10n.permissionsTitle, style: AppTextStyles.headlineLarge),
              const SizedBox(height: 32),
              _PermissionTile(
                icon: Icons.location_on_outlined,
                title: l10n.locationPermission,
                subtitle: l10n.locationPermissionDesc,
                granted: _locationGranted,
                onRequest: _requestLocation,
              ),
              const SizedBox(height: 16),
              _PermissionTile(
                icon: Icons.notifications_outlined,
                title: l10n.notificationPermission,
                subtitle: l10n.notificationPermissionDesc,
                granted: _notificationGranted,
                onRequest: _requestNotifications,
              ),
              const Spacer(),
              AppButton(
                label: l10n.continueText,
                onPressed: _continue,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _PermissionTile extends StatelessWidget {
  const _PermissionTile({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.granted,
    required this.onRequest,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final bool granted;
  final VoidCallback onRequest;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: ListTile(
        leading: Icon(icon, color: AppColors.primary, size: 32),
        title: Text(title, style: AppTextStyles.titleMedium),
        subtitle: Text(subtitle, style: AppTextStyles.bodySmall),
        trailing: granted
            ? const Icon(Icons.check_circle, color: AppColors.success)
            : OutlinedButton(
                onPressed: onRequest,
                // The app theme makes buttons full-width (minimumSize: infinity),
                // which a ListTile trailing slot can't lay out.
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size(0, 40),
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                ),
                child: const Text('Permitir'),
              ),
      ),
    );
  }
}
