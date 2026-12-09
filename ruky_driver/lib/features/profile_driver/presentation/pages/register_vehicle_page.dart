import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/di/providers.dart';
import '../../../auth_driver/presentation/providers/auth_driver_provider.dart';
import '../providers/profile_driver_provider.dart';

/// "Registrar mi vehículo": the driver adds the vehicle they work with
/// (catalog `POST /api/v1/vehicles/me`). It stays "en revisión" until Ruky
/// activates it in the panel; until then it can't take routes or rides.
class RegisterVehiclePage extends ConsumerStatefulWidget {
  const RegisterVehiclePage({super.key});

  @override
  ConsumerState<RegisterVehiclePage> createState() =>
      _RegisterVehiclePageState();
}

class _RegisterVehiclePageState extends ConsumerState<RegisterVehiclePage> {
  final _formKey = GlobalKey<FormState>();
  final _plate = TextEditingController();
  final _brand = TextEditingController();
  final _model = TextEditingController();
  final _year = TextEditingController();
  final _color = TextEditingController();
  int _capacity = 4;
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    for (final c in [_plate, _brand, _model, _year, _color]) {
      c.dispose();
    }
    super.dispose();
  }

  String? _required(String? v) =>
      (v ?? '').trim().isEmpty ? 'Campo obligatorio' : null;

  Future<void> _save() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      await ref.read(dioProvider).post<void>('/api/v1/vehicles/me', data: {
        'plate': _plate.text.trim().toUpperCase(),
        'brand': _brand.text.trim(),
        'model': _model.text.trim(),
        'year': int.parse(_year.text.trim()),
        'color': _color.text.trim(),
        'capacity': _capacity,
      });
      ref
        ..invalidate(vehicleProvider)
        ..invalidate(currentDriverProvider);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Vehículo registrado. Ruky lo revisará y lo activará.'),
        ),
      );
      context.pop();
    } on DioException catch (e) {
      final data = e.response?.data;
      String? detail;
      if (data is Map) {
        final d = data['detail'] ?? data['message'];
        detail = d is List ? d.join(', ') : d as String?;
      }
      setState(
          () => _error = detail ?? 'No se pudo registrar. Revisa tu conexión.');
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final maxYear = DateTime.now().year + 1;
    return Scaffold(
      appBar: AppBar(title: const Text('Registrar mi vehículo')),
      body: Form(
        key: _formKey,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            const Text(
              'Registra el vehículo con el que trabajarás. Ruky lo revisará '
              '(junto con la matrícula que subas en Documentos) y lo activará.',
            ),
            const SizedBox(height: 16),
            TextFormField(
              controller: _plate,
              decoration: const InputDecoration(
                  labelText: 'Placa', hintText: 'PBA-1234'),
              textCapitalization: TextCapitalization.characters,
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp('[A-Za-z0-9-]')),
                LengthLimitingTextInputFormatter(8),
              ],
              validator: (v) => RegExp(r'^[A-Z]{3}-\d{3,4}$')
                      .hasMatch((v ?? '').trim().toUpperCase())
                  ? null
                  : 'Formato ABC-1234',
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _brand,
              decoration: const InputDecoration(
                  labelText: 'Marca', hintText: 'Chevrolet'),
              textCapitalization: TextCapitalization.words,
              validator: _required,
            ),
            const SizedBox(height: 12),
            TextFormField(
              controller: _model,
              decoration:
                  const InputDecoration(labelText: 'Modelo', hintText: 'Aveo'),
              textCapitalization: TextCapitalization.words,
              validator: _required,
            ),
            const SizedBox(height: 12),
            Row(
              children: [
                Expanded(
                  child: TextFormField(
                    controller: _year,
                    decoration: const InputDecoration(labelText: 'Año'),
                    keyboardType: TextInputType.number,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                    validator: (v) {
                      final y = int.tryParse((v ?? '').trim());
                      return y == null || y < 2000 || y > maxYear
                          ? 'Entre 2000 y $maxYear'
                          : null;
                    },
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: TextFormField(
                    controller: _color,
                    decoration: const InputDecoration(labelText: 'Color'),
                    textCapitalization: TextCapitalization.sentences,
                    validator: _required,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 16),
            const Text('Tipo de vehículo'),
            RadioListTile<int>(
              value: 4,
              groupValue: _capacity,
              onChanged: (v) => setState(() => _capacity = v ?? 4),
              title: const Text('Auto (5 asientos: 4 pasajeros)'),
              contentPadding: EdgeInsets.zero,
            ),
            RadioListTile<int>(
              value: 6,
              groupValue: _capacity,
              onChanged: (v) => setState(() => _capacity = v ?? 6),
              title: const Text('Van (7 asientos: 6 pasajeros)'),
              contentPadding: EdgeInsets.zero,
            ),
            if (_error != null)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(_error!,
                    style:
                        TextStyle(color: Theme.of(context).colorScheme.error)),
              ),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _saving ? null : _save,
              child: _saving
                  ? const SizedBox(
                      height: 20,
                      width: 20,
                      child: CircularProgressIndicator(strokeWidth: 2))
                  : const Text('Registrar vehículo'),
            ),
          ],
        ),
      ),
    );
  }
}
