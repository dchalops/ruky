import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../../../shared/widgets/app_text_field.dart';
import '../../../../shared/widgets/empty_state.dart';
import '../../../../shared/widgets/error_state.dart';
import '../../../payments/presentation/providers/payment_provider.dart';
import '../providers/profile_provider.dart';

class FavoriteLocationsPage extends ConsumerWidget {
  const FavoriteLocationsPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final favoritesAsync = ref.watch(favoriteLocationsProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('Ubicaciones favoritas')),
      floatingActionButton: FloatingActionButton(
        onPressed: () => _showAddDialog(context, ref),
        child: const Icon(Icons.add),
      ),
      body: favoritesAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorState(
          message: e.toString(),
          onRetry: () => ref.invalidate(favoriteLocationsProvider),
        ),
        data: (favorites) {
          if (favorites.isEmpty) {
            return EmptyState.variant(
              EmptyVariant.emptyFavorites,
              actionLabel: 'Agregar',
              onAction: () => _showAddDialog(context, ref),
            );
          }

          return ListView.builder(
            padding: const EdgeInsets.all(16),
            itemCount: favorites.length,
            itemBuilder: (context, index) {
              final fav = favorites[index];
              final icon = switch (fav.label.toLowerCase()) {
                'casa' || 'home' => Icons.home,
                'trabajo' || 'work' => Icons.work,
                _ => Icons.star,
              };

              return Dismissible(
                key: ValueKey(fav.id),
                direction: DismissDirection.endToStart,
                background: Container(
                  alignment: Alignment.centerRight,
                  padding: const EdgeInsets.only(right: 20),
                  color: AppColors.error,
                  child: const Icon(Icons.delete, color: AppColors.white),
                ),
                onDismissed: (_) {
                  ref
                      .read(profileRemoteProvider)
                      .deleteFavoriteLocation(fav.id);
                  ref.invalidate(favoriteLocationsProvider);
                },
                child: Card(
                  child: ListTile(
                    leading: Icon(icon, color: AppColors.primary),
                    title: Text(fav.label),
                    subtitle: Text(
                      fav.address,
                      style: AppTextStyles.bodySmall,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ),
              );
            },
          );
        },
      ),
    );
  }

  void _showAddDialog(BuildContext context, WidgetRef ref) {
    final labelCtrl = TextEditingController();
    final addressCtrl = TextEditingController();

    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(
          24,
          24,
          24,
          MediaQuery.of(ctx).viewInsets.bottom + 24,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Nueva ubicación', style: AppTextStyles.titleLarge),
            const SizedBox(height: 16),
            AppTextField(
              label: 'Nombre',
              controller: labelCtrl,
              hint: 'Casa, Trabajo, etc.',
              textInputAction: TextInputAction.next,
            ),
            const SizedBox(height: 12),
            AppTextField(
              label: 'Direccion',
              controller: addressCtrl,
              hint: 'Buscar direccion...',
              prefixIcon: Icons.search,
              textInputAction: TextInputAction.done,
            ),
            const SizedBox(height: 16),
            AppButton(
              label: 'Guardar',
              onPressed: () async {
                if (labelCtrl.text.isEmpty || addressCtrl.text.isEmpty) {
                  return;
                }
                Navigator.pop(ctx);
                await ref.read(profileRemoteProvider).addFavoriteLocation(
                      label: labelCtrl.text.trim(),
                      address: addressCtrl.text.trim(),
                      lat: -0.1807, // Default Quito — would use geocoding
                      lng: -78.4678,
                    );
                ref.invalidate(favoriteLocationsProvider);
              },
            ),
          ],
        ),
      ),
    );
  }
}
