import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../shared/widgets/face_capture_view.dart';
import '../../domain/entities/face_challenge.dart';
import '../providers/auth_driver_provider.dart';

/// Face sign-in for drivers (replaces the SMS code). The first face sign-in
/// enrolls the face; staff compare it with the ID card during KYC.
class FaceVerifyPage extends ConsumerStatefulWidget {
  const FaceVerifyPage({required this.challenge, super.key});

  final FaceChallenge challenge;

  @override
  ConsumerState<FaceVerifyPage> createState() => _FaceVerifyPageState();
}

class _FaceVerifyPageState extends ConsumerState<FaceVerifyPage> {
  int _attempt = 0;
  bool _challengeUsed = false;
  String? _error;

  Future<void> _onCaptured(FaceCaptureResult result) async {
    final challengeId = _challengeUsed ? null : widget.challenge.challengeId;
    _challengeUsed = true;
    setState(() => _error = null);
    await ref.read(faceVerifyProvider.notifier).verify(
          phone: widget.challenge.phone,
          challengeId: challengeId,
          frontImage: result.front,
          turnImage: result.turn,
          register: widget.challenge.register,
        );
  }

  void _retry() => setState(() {
        _error = null;
        _attempt++;
      });

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final state = ref.watch(faceVerifyProvider);

    ref.listen(faceVerifyProvider, (_, next) {
      if (next is AuthDriverAuthenticated) {
        context.go('/home');
      } else if (next is AuthDriverNotApproved) {
        context.go('/pending-kyc');
      } else if (next is AuthDriverError) {
        setState(() => _error = next.message);
      }
    });

    final enrolled = widget.challenge.faceEnrolled;
    final sending = state is AuthDriverLoading ||
        state is AuthDriverAuthenticated ||
        state is AuthDriverNotApproved;

    return Scaffold(
      appBar: AppBar(leading: const BackButton()),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                enrolled ? 'Verifica que eres tú' : 'Registra tu rostro',
                style: theme.textTheme.headlineSmall
                    ?.copyWith(fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 8),
              Text(
                enrolled
                    ? 'Mira a la cámara para iniciar sesión.'
                    : 'Desde ahora iniciarás sesión con tu rostro en lugar de un código por SMS. Ruky lo comparará con tu cédula.',
                style: theme.textTheme.bodyLarge
                    ?.copyWith(color: theme.colorScheme.onSurfaceVariant),
              ),
              const SizedBox(height: 24),
              if (_error != null) ...[
                Icon(
                  Icons.error_outline_rounded,
                  size: 56,
                  color: theme.colorScheme.error,
                ),
                const SizedBox(height: 12),
                Text(
                  _error!,
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodyLarge,
                ),
                const SizedBox(height: 24),
                FilledButton(
                  onPressed: _retry,
                  child: const Text('Intentar de nuevo'),
                ),
                TextButton(
                  onPressed: () => context.go('/login'),
                  child: const Text('Cambiar número'),
                ),
              ] else if (sending) ...[
                const SizedBox(height: 80),
                const Center(child: CircularProgressIndicator()),
                const SizedBox(height: 16),
                Text(
                  'Verificando tu rostro…',
                  textAlign: TextAlign.center,
                  style: theme.textTheme.bodyLarge,
                ),
              ] else
                FaceCaptureView(
                  key: ValueKey(_attempt),
                  onCaptured: _onCaptured,
                ),
              const SizedBox(height: 24),
              Text(
                'Consejos: buena luz, sin gafas oscuras ni gorra, y el teléfono a la altura de tus ojos.',
                textAlign: TextAlign.center,
                style: theme.textTheme.bodySmall
                    ?.copyWith(color: theme.colorScheme.outline),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
