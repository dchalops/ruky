import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/di/providers.dart';
import '../providers/auth_driver_provider.dart';

class PendingKycPage extends ConsumerStatefulWidget {
  const PendingKycPage({super.key});

  @override
  ConsumerState<PendingKycPage> createState() => _PendingKycPageState();
}

/// Waits for Ruky to approve the documents: re-checks every 10 s and goes to
/// Inicio as soon as the KYC is approved (before, the driver had to close and
/// reopen the app).
class _PendingKycPageState extends ConsumerState<PendingKycPage> {
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    _poll = Timer.periodic(
      const Duration(seconds: 10),
      (_) => ref.invalidate(currentDriverProvider),
    );
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final ref = this.ref;
    ref.listen(currentDriverProvider, (_, next) {
      final d = next.valueOrNull;
      if (d != null && d.isApproved && d.firstName.trim().isNotEmpty) {
        context.go('/home');
      }
    });
    final driverAsync = ref.watch(currentDriverProvider);

    return Scaffold(
      appBar: AppBar(
        title: const Text('Verificación pendiente'),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh),
            onPressed: () => ref.invalidate(currentDriverProvider),
          ),
        ],
      ),
      body: driverAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(child: Text('Error: $e')),
        data: (driver) => driver.firstName.trim().isEmpty
            ? const _CompleteNameForm()
            : Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(
                      driver.isRejected
                          ? Icons.cancel_outlined
                          : Icons.hourglass_top,
                      size: 80,
                      color: driver.isRejected ? Colors.red : Colors.orange,
                    ),
                    const SizedBox(height: 24),
                    Text(
                      driver.isRejected
                          ? 'Documentos rechazados'
                          : 'Verificación en proceso',
                      style:
                          Theme.of(context).textTheme.headlineSmall?.copyWith(
                                fontWeight: FontWeight.bold,
                              ),
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 16),
                    Text(
                      driver.isRejected
                          ? 'Tus documentos fueron rechazados. Por favor, vuelve a subirlos con la información correcta.'
                          : 'Estamos verificando tus documentos. Este proceso puede tomar hasta 48 horas.',
                      style: Theme.of(context).textTheme.bodyLarge?.copyWith(
                            color: Colors.grey[600],
                          ),
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: 32),
                    ElevatedButton.icon(
                      onPressed: () => context.push('/documents'),
                      icon: const Icon(Icons.upload_file),
                      label: Text(
                        driver.isRejected
                            ? 'Subir documentos nuevamente'
                            : 'Ver documentos',
                      ),
                    ),
                    const SizedBox(height: 8),
                    OutlinedButton.icon(
                      onPressed: () => context.push('/vehicle/register'),
                      icon: const Icon(Icons.directions_car_outlined),
                      label: const Text('Registrar mi vehículo'),
                    ),
                    const SizedBox(height: 16),
                    TextButton(
                      onPressed: () async {
                        final tokenStorage = ref.read(
                          tokenStorageProvider,
                        );
                        await tokenStorage.clearTokens();
                        if (context.mounted) context.go('/login');
                      },
                      child: const Text('Cerrar sesión'),
                    ),
                  ],
                ),
              ),
      ),
    );
  }
}

/// New driver (signed up with the face): name first, then the documents.
class _CompleteNameForm extends ConsumerStatefulWidget {
  const _CompleteNameForm();

  @override
  ConsumerState<_CompleteNameForm> createState() => _CompleteNameFormState();
}

class _CompleteNameFormState extends ConsumerState<_CompleteNameForm> {
  final _first = TextEditingController();
  final _last = TextEditingController();
  final _formKey = GlobalKey<FormState>();
  bool _saving = false;

  @override
  void dispose() {
    _first.dispose();
    _last.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() => _saving = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(profileDriverDatasourceProvider).updateProfile({
        'firstName': _first.text.trim(),
        'lastName': _last.text.trim(),
      });
      ref.invalidate(currentDriverProvider);
    } on Object {
      messenger.showSnackBar(
        const SnackBar(content: Text('No se pudo guardar. Intenta de nuevo.')),
      );
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    String? required(String? v) =>
        (v ?? '').trim().isEmpty ? 'Campo obligatorio' : null;
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const SizedBox(height: 24),
            Text(
              '¡Bienvenido a Ruky!',
              style: Theme.of(context)
                  .textTheme
                  .headlineSmall
                  ?.copyWith(fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 8),
            const Text(
              'Escribe tu nombre como aparece en tu cédula. Después sube tus '
              'documentos para que Ruky apruebe tu cuenta.',
            ),
            const SizedBox(height: 24),
            TextFormField(
              controller: _first,
              decoration: const InputDecoration(labelText: 'Nombres'),
              textCapitalization: TextCapitalization.words,
              textInputAction: TextInputAction.next,
              validator: required,
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _last,
              decoration: const InputDecoration(labelText: 'Apellidos'),
              textCapitalization: TextCapitalization.words,
              textInputAction: TextInputAction.done,
              validator: required,
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              onPressed: _saving ? null : _save,
              child: _saving
                  ? const SizedBox(
                      height: 20,
                      width: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Text('Continuar'),
            ),
          ],
        ),
      ),
    );
  }
}
