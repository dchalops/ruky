import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../../app/di/providers.dart';

/// user-service `/api/v1/users/me/emergency-contacts` (passengers and drivers).
const _path = '/api/v1/users/me/emergency-contacts';
const maxEmergencyContacts = 5;

class EmergencyContactItem {
  const EmergencyContactItem({
    required this.id,
    required this.name,
    required this.phone,
    required this.relationship,
    required this.isPrimary,
  });

  factory EmergencyContactItem.fromJson(Map<String, dynamic> j) =>
      EmergencyContactItem(
        id: j['id'] as String,
        name: j['name'] as String? ?? '',
        phone: j['phone'] as String? ?? '',
        relationship: j['relationship'] as String? ?? '',
        isPrimary: j['isPrimary'] as bool? ?? false,
      );

  final String id;
  final String name;
  final String phone;
  final String relationship;
  final bool isPrimary;
}

final myEmergencyContactsProvider =
    FutureProvider.autoDispose<List<EmergencyContactItem>>((ref) async {
  final res = await ref.watch(dioProvider).get<Map<String, dynamic>>(_path);
  return ((res.data?['data'] as List?) ?? const [])
      .cast<Map<String, dynamic>>()
      .map(EmergencyContactItem.fromJson)
      .toList();
});

String _errorText(Object e) {
  if (e is DioException) {
    final data = e.response?.data;
    if (data is Map) {
      final detail = data['detail'] ?? data['message'];
      if (detail is String && detail.isNotEmpty) return detail;
      if (detail is List && detail.isNotEmpty) return detail.join(', ');
    }
    if (e.response == null) return 'Sin conexión. Intenta de nuevo.';
  }
  return 'No se pudo guardar. Intenta de nuevo.';
}

/// "Contactos de emergencia": who to call if something happens on a trip.
/// Add, edit, mark as primary and delete (up to [maxEmergencyContacts]).
class EmergencyContactsPage extends ConsumerWidget {
  const EmergencyContactsPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final async = ref.watch(myEmergencyContactsProvider);
    final contacts = async.valueOrNull ?? const <EmergencyContactItem>[];

    return Scaffold(
      appBar: AppBar(title: const Text('Contactos de emergencia')),
      floatingActionButton:
          async.hasValue && contacts.length < maxEmergencyContacts
              ? FloatingActionButton.extended(
                  onPressed: () => _openForm(context),
                  icon: const Icon(Icons.add),
                  label: const Text('Agregar'),
                )
              : null,
      body: async.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(_errorText(e), textAlign: TextAlign.center),
                const SizedBox(height: 12),
                OutlinedButton(
                  onPressed: () => ref.invalidate(myEmergencyContactsProvider),
                  child: const Text('Reintentar'),
                ),
              ],
            ),
          ),
        ),
        data: (list) => RefreshIndicator(
          onRefresh: () => ref.refresh(myEmergencyContactsProvider.future),
          child: ListView(
            padding: const EdgeInsets.fromLTRB(16, 16, 16, 96),
            children: [
              Text(
                'Si tienes una emergencia en un viaje, el equipo de Ruky '
                'llamará primero a tu contacto principal. Puedes registrar '
                'hasta $maxEmergencyContacts.',
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 12),
              if (list.isEmpty)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 48),
                  child: Column(
                    children: [
                      Icon(Icons.emergency_outlined, size: 48),
                      SizedBox(height: 8),
                      Text('Aún no tienes contactos de emergencia.'),
                    ],
                  ),
                ),
              for (final c in list) _ContactTile(contact: c),
            ],
          ),
        ),
      ),
    );
  }
}

class _ContactTile extends ConsumerWidget {
  const _ContactTile({required this.contact});

  final EmergencyContactItem contact;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final theme = Theme.of(context);
    final c = contact;
    return Card(
      child: ListTile(
        leading: CircleAvatar(
          backgroundColor: c.isPrimary
              ? theme.colorScheme.errorContainer
              : theme.colorScheme.surfaceContainerHighest,
          child: Icon(
            c.isPrimary ? Icons.star : Icons.person_outline,
            color: c.isPrimary ? theme.colorScheme.error : null,
          ),
        ),
        title: Text(c.name),
        subtitle: Text(
          [c.phone, if (c.relationship.isNotEmpty) c.relationship].join(' · '),
        ),
        onTap: () => _openForm(context, contact: c),
        trailing: PopupMenuButton<String>(
          onSelected: (v) async {
            switch (v) {
              case 'call':
                await launchUrl(Uri(scheme: 'tel', path: c.phone));
              case 'edit':
                await _openForm(context, contact: c);
              case 'primary':
                await _run(
                  context,
                  ref,
                  () => ref.read(dioProvider).patch<void>(
                    '$_path/${c.id}',
                    data: {'isPrimary': true},
                  ),
                  'Ahora ${c.name} es tu contacto principal',
                );
              case 'delete':
                if (await _confirmDelete(context, c.name) && context.mounted) {
                  await _run(
                    context,
                    ref,
                    () => ref.read(dioProvider).delete<void>('$_path/${c.id}'),
                    'Contacto eliminado',
                  );
                }
            }
          },
          itemBuilder: (_) => [
            const PopupMenuItem(value: 'call', child: Text('Llamar')),
            const PopupMenuItem(value: 'edit', child: Text('Editar')),
            if (!c.isPrimary)
              const PopupMenuItem(
                value: 'primary',
                child: Text('Marcar como principal'),
              ),
            const PopupMenuItem(value: 'delete', child: Text('Eliminar')),
          ],
        ),
      ),
    );
  }
}

/// Runs a request, refreshes the list and reports the result.
Future<void> _run(
  BuildContext context,
  WidgetRef ref,
  Future<Object?> Function() request,
  String okText,
) async {
  final messenger = ScaffoldMessenger.of(context);
  try {
    await request();
    ref.invalidate(myEmergencyContactsProvider);
    messenger.showSnackBar(SnackBar(content: Text(okText)));
  } on Object catch (e) {
    messenger.showSnackBar(SnackBar(content: Text(_errorText(e))));
  }
}

Future<bool> _confirmDelete(BuildContext context, String name) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: const Text('¿Eliminar contacto?'),
      content: Text('$name ya no será tu contacto de emergencia.'),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx, false),
          child: const Text('Cancelar'),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(ctx, true),
          child: const Text('Eliminar'),
        ),
      ],
    ),
  );
  return ok ?? false;
}

/// Add (no [contact]) or edit form in a bottom sheet.
Future<void> _openForm(BuildContext context, {EmergencyContactItem? contact}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    builder: (_) => _ContactForm(contact: contact),
  );
}

class _ContactForm extends ConsumerStatefulWidget {
  const _ContactForm({this.contact});

  final EmergencyContactItem? contact;

  @override
  ConsumerState<_ContactForm> createState() => _ContactFormState();
}

class _ContactFormState extends ConsumerState<_ContactForm> {
  late final _name = TextEditingController(text: widget.contact?.name ?? '');
  late final _phone = TextEditingController(text: widget.contact?.phone ?? '');
  late final _relationship =
      TextEditingController(text: widget.contact?.relationship ?? '');
  late bool _primary = widget.contact?.isPrimary ?? false;
  final _formKey = GlobalKey<FormState>();
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    _relationship.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    final body = {
      'name': _name.text.trim(),
      'phone': _phone.text.trim(),
      'relationship': _relationship.text.trim(),
      'isPrimary': _primary,
    };
    try {
      final dio = ref.read(dioProvider);
      final c = widget.contact;
      if (c == null) {
        await dio.post<void>(_path, data: body);
      } else {
        await dio.patch<void>('$_path/${c.id}', data: body);
      }
      ref.invalidate(myEmergencyContactsProvider);
      if (mounted) Navigator.pop(context);
    } on Object catch (e) {
      if (mounted) {
        setState(() {
          _saving = false;
          _error = _errorText(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final editing = widget.contact != null;
    return Padding(
      padding: EdgeInsets.fromLTRB(
        24,
        24,
        24,
        MediaQuery.viewInsetsOf(context).bottom + 24,
      ),
      child: Form(
        key: _formKey,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              editing ? 'Editar contacto' : 'Nuevo contacto',
              style: Theme.of(context).textTheme.titleLarge,
            ),
            const SizedBox(height: 16),
            TextFormField(
              controller: _name,
              decoration: const InputDecoration(labelText: 'Nombre'),
              textCapitalization: TextCapitalization.words,
              textInputAction: TextInputAction.next,
              maxLength: 150,
              validator: (v) =>
                  (v ?? '').trim().isEmpty ? 'Escribe el nombre' : null,
            ),
            TextFormField(
              controller: _phone,
              decoration: const InputDecoration(
                labelText: 'Teléfono',
                hintText: '0991234567 o +593991234567',
              ),
              keyboardType: TextInputType.phone,
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp(r'[\d+ ]')),
              ],
              textInputAction: TextInputAction.next,
              validator: (v) {
                final digits = (v ?? '').replaceAll(RegExp(r'[^\d]'), '');
                return digits.length < 7 || digits.length > 15
                    ? 'Teléfono no válido'
                    : null;
              },
            ),
            const SizedBox(height: 8),
            TextFormField(
              controller: _relationship,
              decoration: const InputDecoration(
                labelText: 'Parentesco (opcional)',
                hintText: 'Madre, esposo, amiga…',
              ),
              textCapitalization: TextCapitalization.sentences,
              textInputAction: TextInputAction.done,
              maxLength: 50,
            ),
            if (!(widget.contact?.isPrimary ?? false))
              CheckboxListTile(
                value: _primary,
                onChanged: (v) => setState(() => _primary = v ?? false),
                title: const Text('Contacto principal'),
                contentPadding: EdgeInsets.zero,
              ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Text(
                  _error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              ),
            const SizedBox(height: 8),
            FilledButton(
              onPressed: _saving ? null : _save,
              child: _saving
                  ? const SizedBox(
                      height: 20,
                      width: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : Text(editing ? 'Guardar cambios' : 'Agregar'),
            ),
          ],
        ),
      ),
    );
  }
}
