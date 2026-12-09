import 'dart:async';
import 'dart:io';

import 'package:camera/camera.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_mlkit_face_detection/google_mlkit_face_detection.dart';
import 'package:permission_handler/permission_handler.dart';

/// The two frames sent to auth-service (`POST /api/v1/auth/face/verify`).
class FaceCaptureResult {
  const FaceCaptureResult({required this.front, required this.turn});

  /// Looking straight at the camera (this one is matched / enrolled).
  final Uint8List front;

  /// Same person with the head turned to one side (active liveness).
  final Uint8List turn;
}

enum _Step { starting, front, turn, done, failed }

/// Guided selfie capture for face sign-in (replaces the SMS code).
///
/// Front camera preview inside an oval. Pictures are taken continuously and
/// checked on the phone with ML Kit (free, offline): first one face looking
/// straight ahead and close enough, then the same face with the head turned.
/// The server re-checks everything (angles, same person, liveness model) and
/// compares the frontal frame with the enrolled face.
///
/// To retry, rebuild it with a new [Key].
class FaceCaptureView extends StatefulWidget {
  const FaceCaptureView({required this.onCaptured, super.key});

  final ValueChanged<FaceCaptureResult> onCaptured;

  @override
  State<FaceCaptureView> createState() => _FaceCaptureViewState();
}

class _FaceCaptureViewState extends State<FaceCaptureView>
    with WidgetsBindingObserver {
  // Client thresholds are stricter than the server's (15° / 18° / 0.15) so a
  // capture accepted here is not rejected there for the same reason.
  static const _frontMaxYaw = 10.0;
  static const _turnMinDelta = 25.0;
  static const _frontMinSize = 0.28;
  static const _turnMinSize = 0.18;
  static const _timeout = Duration(seconds: 45);

  final _detector = FaceDetector(
    options: FaceDetectorOptions(
      enableClassification: true,
      minFaceSize: 0.15,
    ),
  );

  CameraController? _controller;
  _Step _step = _Step.starting;
  String _hint = 'Preparando la cámara…';
  String? _error;
  bool _permissionDenied = false;
  bool _running = false;
  Uint8List? _front;
  double _frontYaw = 0;
  DateTime _deadline = DateTime.now();

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _start();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _running = false;
    _controller?.dispose();
    _detector.close();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.inactive ||
        state == AppLifecycleState.paused) {
      _stopCamera();
    } else if (state == AppLifecycleState.resumed &&
        _controller == null &&
        _step != _Step.done) {
      _start();
    }
  }

  Future<void> _stopCamera() async {
    _running = false;
    final c = _controller;
    _controller = null;
    if (mounted) setState(() {});
    await c?.dispose();
  }

  Future<void> _start() async {
    setState(() {
      _step = _Step.starting;
      _hint = 'Preparando la cámara…';
      _error = null;
      _permissionDenied = false;
      _front = null;
    });
    try {
      final cameras = await availableCameras();
      if (cameras.isEmpty) throw CameraException('NoCamera', null);
      final camera = cameras.firstWhere(
        (c) => c.lensDirection == CameraLensDirection.front,
        orElse: () => cameras.first,
      );
      final controller = CameraController(
        camera,
        ResolutionPreset.medium,
        enableAudio: false,
        imageFormatGroup: ImageFormatGroup.jpeg,
      );
      await controller.initialize();
      await controller.lockCaptureOrientation(DeviceOrientation.portraitUp);
      try {
        await controller.setFlashMode(FlashMode.off);
      } on CameraException {
        // Front cameras usually have no flash.
      }
      if (!mounted) {
        await controller.dispose();
        return;
      }
      setState(() {
        _controller = controller;
        _step = _Step.front;
        _hint = 'Mira directo a la cámara';
      });
      _deadline = DateTime.now().add(_timeout);
      _running = true;
      unawaited(_loop());
    } on CameraException catch (e) {
      final denied = e.code.contains('AccessDenied') ||
          e.code.contains('Permission') ||
          (await Permission.camera.status).isPermanentlyDenied;
      if (!mounted) return;
      setState(() {
        _step = _Step.failed;
        _permissionDenied = denied;
        _error = denied
            ? 'Necesitamos la cámara para verificar tu rostro. Activa el permiso de cámara.'
            : 'No pudimos abrir la cámara frontal.';
      });
    }
  }

  Future<void> _loop() async {
    while (_running && mounted) {
      final controller = _controller;
      if (controller == null || !controller.value.isInitialized) return;
      if (DateTime.now().isAfter(_deadline)) {
        setState(() {
          _step = _Step.failed;
          _error =
              'No logramos capturar tu rostro. Busca un lugar con buena luz, quítate gafas oscuras o gorra e inténtalo de nuevo.';
        });
        _running = false;
        return;
      }

      XFile? shot;
      try {
        shot = await controller.takePicture();
        final bytes = await shot.readAsBytes();
        final faces =
            await _detector.processImage(InputImage.fromFilePath(shot.path));
        final image = await decodeImageFromList(bytes);
        final shortSide =
            (image.width < image.height ? image.width : image.height)
                .toDouble();
        image.dispose();
        if (!_running || !mounted) return;
        _evaluate(faces, bytes, shortSide);
      } on CameraException {
        // A frame can fail while the camera settles: try the next one.
      } finally {
        if (shot != null) {
          unawaited(File(shot.path).delete().catchError((_) => File('')));
        }
      }
      await Future<void>.delayed(const Duration(milliseconds: 150));
    }
  }

  void _evaluate(List<Face> faces, Uint8List bytes, double shortSide) {
    if (faces.isEmpty) {
      return _setHint(
        _step == _Step.front
            ? 'Ubica tu rostro dentro del óvalo'
            : 'Gira la cabeza sin salir del óvalo',
      );
    }
    if (faces.length > 1) {
      return _setHint('Solo debe aparecer una persona');
    }
    final face = faces.first;
    final yaw = face.headEulerAngleY ?? 0;
    final size = shortSide > 0 ? face.boundingBox.width / shortSide : 0.0;

    if (_step == _Step.front) {
      if (size < _frontMinSize)
        return _setHint('Acerca un poco más el teléfono');
      if (yaw.abs() > _frontMaxYaw) return _setHint('Mira directo a la cámara');
      final eyesClosed = (face.leftEyeOpenProbability ?? 1) < 0.3 &&
          (face.rightEyeOpenProbability ?? 1) < 0.3;
      if (eyesClosed) return _setHint('Mantén los ojos abiertos');
      HapticFeedback.lightImpact();
      setState(() {
        _front = bytes;
        _frontYaw = yaw;
        _step = _Step.turn;
        _hint = 'Ahora gira la cabeza lentamente hacia un lado';
      });
      return;
    }

    if (_step == _Step.turn) {
      if (size < _turnMinSize)
        return _setHint('Acerca un poco más el teléfono');
      if ((yaw - _frontYaw).abs() < _turnMinDelta) {
        return _setHint('Gira un poco más la cabeza hacia un lado');
      }
      HapticFeedback.mediumImpact();
      _running = false;
      setState(() {
        _step = _Step.done;
        _hint = 'Listo';
      });
      widget.onCaptured(FaceCaptureResult(front: _front!, turn: bytes));
    }
  }

  void _setHint(String hint) {
    if (mounted && hint != _hint) setState(() => _hint = hint);
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    if (_step == _Step.failed) {
      return Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.no_photography_outlined, size: 56, color: scheme.error),
          const SizedBox(height: 16),
          Text(_error ?? '', textAlign: TextAlign.center),
          const SizedBox(height: 16),
          if (_permissionDenied)
            const OutlinedButton(
              onPressed: openAppSettings,
              child: Text('Abrir ajustes'),
            ),
          TextButton(onPressed: _start, child: const Text('Reintentar')),
        ],
      );
    }

    final controller = _controller;
    final ringColor = switch (_step) {
      _Step.turn => Colors.amber,
      _Step.done => Colors.green,
      _ => scheme.primary,
    };

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 250,
          height: 320,
          decoration: BoxDecoration(
            borderRadius: const BorderRadius.all(Radius.elliptical(125, 160)),
            border: Border.all(color: ringColor, width: 5),
          ),
          child: ClipRRect(
            borderRadius: const BorderRadius.all(Radius.elliptical(120, 155)),
            child: controller != null &&
                    controller.value.isInitialized &&
                    controller.value.previewSize != null
                ? FittedBox(
                    fit: BoxFit.cover,
                    child: SizedBox(
                      // previewSize is landscape; the UI is portrait.
                      width: controller.value.previewSize!.height,
                      height: controller.value.previewSize!.width,
                      child: CameraPreview(controller),
                    ),
                  )
                : ColoredBox(
                    color: Colors.black12,
                    child: Center(
                      child: CircularProgressIndicator(color: scheme.primary),
                    ),
                  ),
          ),
        ),
        const SizedBox(height: 20),
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            _StepDot(
              label: 'De frente',
              done: _step == _Step.turn || _step == _Step.done,
              active: _step == _Step.front,
            ),
            const SizedBox(width: 24),
            _StepDot(
              label: 'Gira la cabeza',
              done: _step == _Step.done,
              active: _step == _Step.turn,
            ),
          ],
        ),
        const SizedBox(height: 16),
        Text(
          _hint,
          textAlign: TextAlign.center,
          style: Theme.of(context)
              .textTheme
              .titleMedium
              ?.copyWith(fontWeight: FontWeight.w600),
        ),
      ],
    );
  }
}

class _StepDot extends StatelessWidget {
  const _StepDot({
    required this.label,
    required this.done,
    required this.active,
  });

  final String label;
  final bool done;
  final bool active;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final color = done
        ? Colors.green
        : active
            ? scheme.primary
            : scheme.outline;
    return Row(
      children: [
        Icon(
          done ? Icons.check_circle : Icons.radio_button_unchecked,
          color: color,
          size: 20,
        ),
        const SizedBox(width: 6),
        Text(label, style: TextStyle(color: color)),
      ],
    );
  }
}
