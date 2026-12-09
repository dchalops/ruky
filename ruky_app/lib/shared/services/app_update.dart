import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:url_launcher/url_launcher.dart';

/// App updates outside Google Play: https://ruky.kuntur.tech/descargas/version.json
/// (published with scripts/publish-apks.sh) says the latest and the minimum
/// build of each app. Below the minimum the app can't be used until it is
/// updated; below the latest it offers the update. Android never installs an
/// APK silently: the download opens in the browser and the user installs it.
const _versionUrl = 'https://ruky.kuntur.tech/descargas/version.json';
const _appKey = 'passenger';

class AppUpdate {
  const AppUpdate(
      {required this.current,
      required this.latest,
      required this.min,
      required this.url,
      this.notes});

  final int current;
  final int latest;
  final int min;
  final String url;
  final String? notes;

  bool get required => current < min;
  bool get available => current < latest;
}

/// null when the check fails (offline, no file): never blocks the app.
Future<AppUpdate?> checkAppUpdate() async {
  // The download is an Android APK: iPhones (installed with Sideloadly) are
  // updated by reinstalling the .ipa, so they never see this prompt.
  if (defaultTargetPlatform != TargetPlatform.android) return null;
  try {
    final info = await PackageInfo.fromPlatform();
    final current = int.tryParse(info.buildNumber) ?? 0;
    final res = await Dio(BaseOptions(
      connectTimeout: const Duration(seconds: 4),
      receiveTimeout: const Duration(seconds: 4),
    )).get<Map<String, dynamic>>(_versionUrl,
        queryParameters: {'t': DateTime.now().millisecondsSinceEpoch});
    final app = res.data?[_appKey] as Map<String, dynamic>?;
    if (app == null) return null;
    return AppUpdate(
      current: current,
      latest: (app['latest'] as num?)?.toInt() ?? 0,
      min: (app['min'] as num?)?.toInt() ?? 0,
      url: app['url'] as String? ?? '',
      notes: app['notes'] as String?,
    );
  } on Object {
    return null;
  }
}

bool _offeredThisSession = false;

/// Checks and, if needed, shows the update screen (required) or dialog
/// (optional, once per app start). Returns true when the app must stop here.
Future<bool> promptAppUpdateIfNeeded(BuildContext context) async {
  final update = await checkAppUpdate();
  if (update == null ||
      !update.available ||
      update.url.isEmpty ||
      !context.mounted) return false;
  if (update.required) {
    await Navigator.of(context, rootNavigator: true).push(
      MaterialPageRoute<void>(
        fullscreenDialog: true,
        builder: (_) => _RequiredUpdatePage(update: update),
      ),
    );
    return true;
  }
  if (_offeredThisSession) return false;
  _offeredThisSession = true;
  final go = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: const Text('Nueva versión disponible'),
      content: Text(update.notes?.isNotEmpty == true
          ? update.notes!
          : 'Hay una versión nueva de Ruky con mejoras y correcciones.'),
      actions: [
        TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Después')),
        FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Actualizar')),
      ],
    ),
  );
  if (go == true) await _download(update.url);
  return false;
}

Future<void> _download(String url) =>
    launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);

class _RequiredUpdatePage extends StatelessWidget {
  const _RequiredUpdatePage({required this.update});

  final AppUpdate update;

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      child: Scaffold(
        body: SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Icon(Icons.system_update, size: 72),
                const SizedBox(height: 16),
                Text(
                  'Actualiza Ruky para continuar',
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.headlineSmall,
                ),
                const SizedBox(height: 12),
                Text(
                  update.notes?.isNotEmpty == true
                      ? update.notes!
                      : 'Esta versión ya no funciona. Descarga la nueva e instálala '
                          '(si el teléfono lo pide, permite instalar desde esta fuente).',
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 24),
                FilledButton.icon(
                  onPressed: () => _download(update.url),
                  icon: const Icon(Icons.download),
                  label: const Text('Descargar actualización'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
