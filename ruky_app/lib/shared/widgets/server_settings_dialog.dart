import 'package:flutter/material.dart';

import '../../core/config/env.dart';
import '../../core/config/server_config.dart';

/// Hidden test setting: change the API address without a new APK.
Future<void> showServerSettingsDialog(BuildContext context) async {
  if (Env.serverLocked) return; // production: fixed server
  final ctrl = TextEditingController(text: Env.apiBaseUrl);
  final result = await showDialog<String>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: const Text('Servidor'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Dirección de la API. «Restablecer» vuelve a la de esta versión '
            '(${Env.buildBaseUrl}).',
            style: const TextStyle(fontSize: 13),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: ctrl,
            keyboardType: TextInputType.url,
            autocorrect: false,
            decoration: const InputDecoration(
              hintText: 'https://….trycloudflare.com',
              border: OutlineInputBorder(),
            ),
          ),
        ],
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(ctx, ''),
          child: const Text('Restablecer'),
        ),
        TextButton(
          onPressed: () => Navigator.pop(ctx),
          child: const Text('Cancelar'),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(ctx, ctrl.text),
          child: const Text('Guardar'),
        ),
      ],
    ),
  );
  if (result == null || !context.mounted) return;
  final messenger = ScaffoldMessenger.of(context);
  if (result.trim().isNotEmpty && Env.normalizeBaseUrl(result) == null) {
    messenger.showSnackBar(
      const SnackBar(
          content:
              Text('Dirección inválida (ej. https://abc.trycloudflare.com)')),
    );
    return;
  }
  await ServerConfig.save(result);
  messenger.showSnackBar(
    SnackBar(content: Text('Servidor: ${Env.apiBaseUrl}')),
  );
}
