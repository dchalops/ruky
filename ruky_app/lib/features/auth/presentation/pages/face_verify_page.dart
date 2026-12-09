import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../../../shared/widgets/face_capture_view.dart';
import '../../domain/entities/face_challenge.dart';
import '../providers/auth_provider.dart';

/// Face sign-in / sign-up (replaces the SMS code).
///
/// New phone → the capture creates the passenger account; existing account
/// without a face → the face is enrolled; otherwise it must match.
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
          register: !widget.challenge.accountExists,
          frontImage: result.front,
          turnImage: result.turn,
        );
  }

  void _retry() => setState(() {
        _error = null;
        _attempt++;
      });

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(faceVerifyProvider);

    ref.listen<AuthState>(faceVerifyProvider, (_, next) {
      if (next is AuthAuthenticated) {
        context.go(
          next.user.isProfileComplete ? '/home' : '/complete-profile',
        );
      } else if (next is AuthError) {
        setState(() => _error = next.message);
      }
    });

    final (title, subtitle) = switch (widget.challenge) {
      FaceChallenge(accountExists: false) => (
          'Crea tu cuenta con tu rostro',
          'Tu rostro será tu forma de iniciar sesión. No usamos códigos por SMS.',
        ),
      FaceChallenge(faceEnrolled: false) => (
          'Registra tu rostro',
          'Desde ahora iniciarás sesión con tu rostro en lugar de un código por SMS.',
        ),
      _ => (
          'Verifica que eres tú',
          'Mira a la cámara para iniciar sesión.',
        ),
    };

    final sending = state is AuthLoading || state is AuthAuthenticated;

    return Scaffold(
      appBar: AppBar(leading: const BackButton()),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(title, style: AppTextStyles.headlineLarge),
              const SizedBox(height: 8),
              Text(
                subtitle,
                style:
                    AppTextStyles.bodyLarge.copyWith(color: AppColors.grey700),
              ),
              const SizedBox(height: 24),
              if (_error != null) ...[
                Icon(
                  Icons.error_outline_rounded,
                  size: 56,
                  color: Theme.of(context).colorScheme.error,
                ),
                const SizedBox(height: 12),
                Text(
                  _error!,
                  textAlign: TextAlign.center,
                  style: AppTextStyles.bodyLarge,
                ),
                const SizedBox(height: 24),
                AppButton(label: 'Intentar de nuevo', onPressed: _retry),
                TextButton(
                  onPressed: () => context.go('/login'),
                  child: const Text('Cambiar número'),
                ),
              ] else if (sending) ...[
                const SizedBox(height: 80),
                const Center(child: CircularProgressIndicator()),
                const SizedBox(height: 16),
                const Text(
                  'Verificando tu rostro…',
                  textAlign: TextAlign.center,
                  style: AppTextStyles.bodyLarge,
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
                style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey500),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
