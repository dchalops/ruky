import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/di/providers.dart';
import '../../../documents/domain/entities/driver_document.dart';
import '../../../documents/presentation/providers/documents_provider.dart';
import '../../../../shared/widgets/birthday_picker.dart';
import '../../../../shared/widgets/blood_type_picker.dart';
import '../providers/profile_driver_provider.dart';

class ProfileDriverPage extends ConsumerWidget {
  const ProfileDriverPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final driverAsync = ref.watch(driverProfileProvider);
    final vehicleAsync = ref.watch(vehicleProvider);
    final docsAsync = ref.watch(documentsProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('Perfil')),
      body: driverAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(child: Text('Error: $e')),
        data: (driver) => SingleChildScrollView(
          padding: const EdgeInsets.all(16),
          child: Column(
            children: [
              // Avatar + info
              CircleAvatar(
                radius: 48,
                backgroundImage: driver.avatarUrl != null
                    ? CachedNetworkImageProvider(driver.avatarUrl!)
                    : null,
                child: driver.avatarUrl == null
                    ? const Icon(Icons.person, size: 48)
                    : null,
              ),
              const SizedBox(height: 12),
              Text(
                driver.fullName,
                style: Theme.of(context).textTheme.titleLarge?.copyWith(
                      fontWeight: FontWeight.bold,
                    ),
              ),
              const SizedBox(height: 4),
              Text(
                driver.phone,
                style: TextStyle(color: Colors.grey[600]),
              ),
              const SizedBox(height: 8),

              // Rating
              if (driver.rating != null)
                Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    const Icon(Icons.star, color: Colors.amber, size: 20),
                    const SizedBox(width: 4),
                    Text(
                      driver.rating!.toStringAsFixed(1),
                      style: const TextStyle(
                        fontWeight: FontWeight.bold,
                        fontSize: 16,
                      ),
                    ),
                    if (driver.totalTrips != null) ...[
                      const SizedBox(width: 8),
                      Text(
                        '${driver.totalTrips} viajes',
                        style: TextStyle(color: Colors.grey[600]),
                      ),
                    ],
                  ],
                ),
              const SizedBox(height: 24),

              // Vehicle info
              vehicleAsync.when(
                data: (vehicle) => Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            const Icon(Icons.directions_bus),
                            const SizedBox(width: 8),
                            Text(
                              'Vehículo',
                              style: Theme.of(context)
                                  .textTheme
                                  .titleSmall
                                  ?.copyWith(fontWeight: FontWeight.bold),
                            ),
                          ],
                        ),
                        const SizedBox(height: 12),
                        if (vehicle.isPendingReview)
                          Padding(
                            padding: const EdgeInsets.only(bottom: 8),
                            child: Text(
                              'En revisión: Ruky lo activará pronto.',
                              style: TextStyle(color: Colors.orange[800]),
                            ),
                          ),
                        _InfoRow(label: 'Placa', value: vehicle.plate),
                        _InfoRow(label: 'Modelo', value: vehicle.model),
                        _InfoRow(label: 'Color', value: vehicle.color),
                        _InfoRow(
                          label: 'Categoría',
                          value: vehicle.categoryName,
                        ),
                      ],
                    ),
                  ),
                ),
                loading: () => const Card(
                  child: Padding(
                    padding: EdgeInsets.all(24),
                    child: Center(child: CircularProgressIndicator()),
                  ),
                ),
                // No vehicle yet: the driver registers it.
                error: (_, __) => Card(
                  child: ListTile(
                    leading: const Icon(Icons.directions_car_outlined),
                    title: const Text('Aún no tienes vehículo'),
                    subtitle:
                        const Text('Regístralo para tomar rutas y carreras'),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () => context.push('/vehicle/register'),
                  ),
                ),
              ),
              const SizedBox(height: 16),

              // Documents semaphore
              docsAsync.when(
                data: (docs) {
                  final required =
                      ref.watch(requiredDocumentTypesProvider).valueOrNull ??
                          DriverDocument.requiredTypes;
                  final approved = docs
                      .where((d) => d.isApproved && required.contains(d.type))
                      .length;
                  final total = required.length;
                  final allGreen = approved == total;

                  return Card(
                    child: ListTile(
                      leading: Icon(
                        allGreen ? Icons.check_circle : Icons.warning,
                        color: allGreen ? Colors.green : Colors.orange,
                      ),
                      title: const Text('Documentos'),
                      subtitle: Text('$approved/$total obligatorios aprobados'),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () => context.push('/documents'),
                    ),
                  );
                },
                loading: () => const SizedBox.shrink(),
                error: (_, __) => const SizedBox.shrink(),
              ),
              const SizedBox(height: 8),

              // Cumpleaños + emergencia: tipo de sangre y contactos (editables)
              Card(
                child: Column(
                  children: [
                    ListTile(
                      leading: Icon(Icons.cake_outlined,
                          color: Theme.of(context).colorScheme.primary),
                      title: const Text('Cumpleaños'),
                      subtitle: Text(
                          formatBirthday(driver.birthday) ?? 'No registrado'),
                      trailing: const Icon(Icons.edit_outlined),
                      onTap: () =>
                          _editBirthday(context, ref, driver.birthday),
                    ),
                    const Divider(height: 1),
                    ListTile(
                      leading: Icon(Icons.bloodtype_outlined,
                          color: Theme.of(context).colorScheme.error),
                      title: const Text('Tipo de sangre'),
                      subtitle: Text(driver.bloodType ?? 'No registrado'),
                      trailing: const Icon(Icons.edit_outlined),
                      onTap: () =>
                          _editBloodType(context, ref, driver.bloodType),
                    ),
                    const Divider(height: 1),
                    ListTile(
                      leading: const Icon(Icons.emergency_outlined),
                      title: const Text('Contactos de emergencia'),
                      subtitle: const Text('A quién llamamos si te pasa algo'),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () => context.push('/emergency-contacts'),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 8),

              // Menu items
              Card(
                child: Column(
                  children: [
                    ListTile(
                      leading: const Icon(Icons.attach_money),
                      title: const Text('Ganancias'),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () => context.push('/earnings'),
                    ),
                    const Divider(height: 1),
                    ListTile(
                      leading: const Icon(Icons.schedule),
                      title: const Text('Horarios'),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () => context.push('/schedule'),
                    ),
                    const Divider(height: 1),
                    ListTile(
                      leading: const Icon(Icons.support_agent),
                      title: const Text('Hablar con Ruky'),
                      subtitle:
                          const Text('Pagos, suscripción, viajes o problemas'),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () => context.push('/support'),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 16),

              // Logout
              Card(
                child: ListTile(
                  leading: const Icon(Icons.logout, color: Colors.red),
                  title: const Text(
                    'Cerrar sesión',
                    style: TextStyle(color: Colors.red),
                  ),
                  onTap: () => _confirmLogout(context, ref),
                ),
              ),
              const SizedBox(height: 24),
            ],
          ),
        ),
      ),
    );
  }

  void _confirmLogout(BuildContext context, WidgetRef ref) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Cerrar sesión'),
        content: const Text('¿Estás seguro de cerrar sesión?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancelar'),
          ),
          ElevatedButton(
            onPressed: () async {
              Navigator.pop(ctx);
              final tokenStorage = ref.read(tokenStorageProvider);
              await tokenStorage.clearTokens();
              if (context.mounted) context.go('/login');
            },
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.red,
              foregroundColor: Colors.white,
            ),
            child: const Text('Cerrar sesión'),
          ),
        ],
      ),
    );
  }

  Future<void> _editBirthday(
    BuildContext context,
    WidgetRef ref,
    String? current,
  ) async {
    var selected = current;
    final save = await showModalBottomSheet<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) => Padding(
          padding: const EdgeInsets.fromLTRB(24, 24, 24, 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              BirthdayPicker(
                value: selected,
                onChanged: (v) => setSheet(() => selected = v),
              ),
              const SizedBox(height: 20),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('Guardar'),
              ),
            ],
          ),
        ),
      ),
    );
    if (save != true || selected == current || !context.mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref
          .read(profileDriverDatasourceProvider)
          .updateProfile({'birthday': selected ?? ''});
      ref.invalidate(driverProfileProvider);
      messenger.showSnackBar(
        const SnackBar(content: Text('Cumpleaños actualizado')),
      );
    } on Object {
      messenger.showSnackBar(
        const SnackBar(content: Text('No se pudo guardar. Intenta de nuevo.')),
      );
    }
  }

  Future<void> _editBloodType(
    BuildContext context,
    WidgetRef ref,
    String? current,
  ) async {
    var selected = current;
    final save = await showModalBottomSheet<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setSheet) => Padding(
          padding: const EdgeInsets.fromLTRB(24, 24, 24, 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              BloodTypePicker(
                value: selected,
                onChanged: (v) => setSheet(() => selected = v),
              ),
              const SizedBox(height: 20),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('Guardar'),
              ),
            ],
          ),
        ),
      ),
    );
    if (save != true || selected == current || !context.mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref
          .read(profileDriverDatasourceProvider)
          .updateProfile({'bloodType': selected ?? ''});
      ref.invalidate(driverProfileProvider);
      messenger.showSnackBar(
        const SnackBar(content: Text('Tipo de sangre actualizado')),
      );
    } on Object {
      messenger.showSnackBar(
        const SnackBar(content: Text('No se pudo guardar. Intenta de nuevo.')),
      );
    }
  }
}

class _InfoRow extends StatelessWidget {
  const _InfoRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Row(
        children: [
          SizedBox(
            width: 80,
            child: Text(
              label,
              style: TextStyle(color: Colors.grey[600], fontSize: 13),
            ),
          ),
          Expanded(
            child: Text(value, style: const TextStyle(fontSize: 14)),
          ),
        ],
      ),
    );
  }
}
