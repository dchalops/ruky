import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/di/providers.dart';
import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/services/push_registration.dart';
import '../../../auth/presentation/providers/auth_provider.dart';
import '../providers/profile_provider.dart';

class ProfilePage extends ConsumerWidget {
  const ProfilePage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context)!;
    final userAsync = ref.watch(currentUserProvider);

    return Scaffold(
      appBar: AppBar(title: Text(l10n.profile)),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          // Avatar & name
          userAsync.when(
            loading: () => const Center(child: CircularProgressIndicator()),
            error: (_, __) => const SizedBox.shrink(),
            data: (user) => Column(
              children: [
                Stack(
                  children: [
                    CircleAvatar(
                      radius: 48,
                      backgroundColor: AppColors.grey200,
                      backgroundImage: user.avatarUrl != null
                          ? CachedNetworkImageProvider(user.avatarUrl!)
                          : null,
                      child: user.avatarUrl == null
                          ? const Icon(Icons.person,
                              size: 48, color: AppColors.grey500)
                          : null,
                    ),
                    Positioned(
                      bottom: 0,
                      right: 0,
                      child: CircleAvatar(
                        radius: 16,
                        backgroundColor: AppColors.primary,
                        child: IconButton(
                          icon: const Icon(Icons.edit,
                              size: 16, color: AppColors.white),
                          onPressed: () => context.push('/profile/edit'),
                          padding: EdgeInsets.zero,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                Text(
                  '${user.firstName ?? ''} ${user.lastName ?? ''}',
                  style: AppTextStyles.titleLarge,
                ),
                Text(
                  user.phone,
                  style: AppTextStyles.bodyMedium
                      .copyWith(color: AppColors.grey500),
                ),
                if (user.email != null)
                  Text(
                    user.email!,
                    style: AppTextStyles.bodySmall
                        .copyWith(color: AppColors.grey500),
                  ),
              ],
            ),
          ),

          const SizedBox(height: 24),

          _ProfileMenuItem(
            icon: Icons.person_outline,
            label: l10n.editProfile,
            onTap: () => context.push('/profile/edit'),
          ),
          _ProfileMenuItem(
            icon: Icons.emergency_outlined,
            label: 'Contactos de emergencia',
            onTap: () => context.push('/profile/emergency-contacts'),
          ),
          _ProfileMenuItem(
            icon: Icons.star_border,
            label: 'Ubicaciones favoritas',
            onTap: () => context.push('/profile/favorites'),
          ),
          _ProfileMenuItem(
            icon: Icons.account_balance_wallet_outlined,
            label: 'Mi saldo',
            onTap: () => context.push('/wallet'),
          ),
          _ProfileMenuItem(
            icon: Icons.card_giftcard_outlined,
            label: 'Referir a un amigo',
            onTap: () => context.push('/referrals'),
          ),
          _ProfileMenuItem(
            icon: Icons.payment_outlined,
            label: 'Metodos de pago',
            onTap: () => context.push('/payment-methods'),
          ),
          _ProfileMenuItem(
            icon: Icons.history_outlined,
            label: l10n.tripHistory,
            onTap: () => context.go('/trips'),
          ),
          _ProfileMenuItem(
            icon: Icons.notifications_outlined,
            label: 'Preferencias de notificacion',
            onTap: () => context.push('/notification-preferences'),
          ),
          _ProfileMenuItem(
            icon: Icons.help_outline,
            label: 'Soporte',
            onTap: () => context.push('/support'),
          ),

          const SizedBox(height: 24),
          _ProfileMenuItem(
            icon: Icons.logout,
            label: l10n.logout,
            isDestructive: true,
            onTap: () => _showLogoutDialog(context, ref, l10n),
          ),
          _ProfileMenuItem(
            icon: Icons.delete_forever,
            label: 'Eliminar cuenta',
            isDestructive: true,
            onTap: () => _showDeleteAccountDialog(context, ref),
          ),
        ],
      ),
    );
  }

  void _showLogoutDialog(
    BuildContext context,
    WidgetRef ref,
    AppLocalizations l10n,
  ) {
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(l10n.logoutConfirmation),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text(l10n.cancel),
          ),
          ElevatedButton(
            onPressed: () async {
              Navigator.pop(ctx);
              await unregisterPushToken(ref.read(dioProvider), ref.invalidate);
              await ref.read(authRepositoryProvider).logout();
              if (context.mounted) context.go('/login');
            },
            child: Text(l10n.logout),
          ),
        ],
      ),
    );
  }

  void _showDeleteAccountDialog(BuildContext context, WidgetRef ref) {
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Eliminar cuenta'),
        content: const Text(
          'Esta accion es irreversible. Se borrarán todos tus datos. Estas seguro?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancelar'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: AppColors.error),
            onPressed: () async {
              Navigator.pop(ctx);
              await ref.read(editProfileProvider.notifier).deleteAccount();
              if (context.mounted) context.go('/login');
            },
            child: const Text('Eliminar'),
          ),
        ],
      ),
    );
  }
}

class _ProfileMenuItem extends StatelessWidget {
  const _ProfileMenuItem({
    required this.icon,
    required this.label,
    required this.onTap,
    this.isDestructive = false,
  });

  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool isDestructive;

  @override
  Widget build(BuildContext context) {
    final color = isDestructive ? AppColors.error : null;

    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        leading: Icon(icon, color: color),
        title: Text(
          label,
          style: isDestructive
              ? AppTextStyles.bodyLarge.copyWith(color: AppColors.error)
              : null,
        ),
        trailing: isDestructive
            ? null
            : const Icon(Icons.chevron_right, color: AppColors.grey500),
        onTap: onTap,
      ),
    );
  }
}
