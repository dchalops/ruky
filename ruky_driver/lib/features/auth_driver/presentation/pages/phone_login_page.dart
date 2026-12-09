import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../../../shared/widgets/gradient_header.dart';
import '../../../../shared/widgets/server_settings_dialog.dart';
import '../../domain/entities/face_challenge.dart';
import '../providers/auth_driver_provider.dart';

class PhoneLoginPage extends ConsumerStatefulWidget {
  const PhoneLoginPage({super.key});

  @override
  ConsumerState<PhoneLoginPage> createState() => _PhoneLoginPageState();
}

class _PhoneLoginPageState extends ConsumerState<PhoneLoginPage> {
  final _phoneController = TextEditingController();
  final _formKey = GlobalKey<FormState>();

  @override
  void dispose() {
    _phoneController.dispose();
    super.dispose();
  }

  Future<void> _offerRegistration(FaceChallenge challenge) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Regístrate como conductor'),
        content: Text(
          challenge.accountExists
              ? 'Este número ya usa Ruky como pasajero. Puedes ser también '
                  'conductor con la misma cuenta y el mismo rostro: seguirás '
                  'usando la app de pasajeros. Después subirás tus documentos '
                  'y Ruky los revisará antes de que puedas trabajar.'
              : 'Este número aún no tiene cuenta. Regístrate con tu rostro y '
                  'después sube tus documentos: Ruky los revisará antes de que '
                  'puedas trabajar.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancelar'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Registrarme'),
          ),
        ],
      ),
    );
    if (ok == true && mounted) {
      await context.push('/face', extra: challenge.asRegistration());
    }
  }

  @override
  Widget build(BuildContext context) {
    final authState = ref.watch(faceChallengeProvider);

    ref.listen(faceChallengeProvider, (_, state) {
      if (state is FaceChallengeReady) {
        context.push('/face', extra: state.challenge);
      } else if (state is FaceRegistrationOffer) {
        _offerRegistration(state.challenge);
      } else if (state is AuthDriverError) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(state.message)),
        );
      }
    });

    return Scaffold(
      body: LayoutBuilder(
        builder: (context, constraints) => SingleChildScrollView(
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: constraints.maxHeight),
            child: IntrinsicHeight(
              child: Form(
                key: _formKey,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    GradientHeader(
                      padding: const EdgeInsets.fromLTRB(24, 32, 24, 36),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          GestureDetector(
                            // Hidden: change the server (test builds).
                            onLongPress: () =>
                                showServerSettingsDialog(context),
                            child: Container(
                              width: 64,
                              height: 64,
                              decoration: BoxDecoration(
                                color: AppColors.white,
                                borderRadius: BorderRadius.circular(20),
                                boxShadow: [
                                  BoxShadow(
                                    color: Colors.black.withValues(alpha: 0.2),
                                    blurRadius: 20,
                                    offset: const Offset(0, 8),
                                  ),
                                ],
                              ),
                              child: const Icon(
                                Icons.directions_bus_rounded,
                                size: 36,
                                color: AppColors.primary,
                              ),
                            ),
                          ),
                          const SizedBox(height: 24),
                          const Text(
                            'Ruky Conductor',
                            style: TextStyle(
                              fontSize: 32,
                              fontWeight: FontWeight.w800,
                              letterSpacing: -0.5,
                              color: AppColors.white,
                            ),
                          ),
                          const SizedBox(height: 8),
                          Text(
                            'Ingresa tu número de celular para comenzar',
                            style: Theme.of(context)
                                .textTheme
                                .bodyLarge
                                ?.copyWith(
                                  color: AppColors.white.withValues(alpha: 0.9),
                                ),
                          ),
                        ],
                      ),
                    ),
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.all(24),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            const SizedBox(height: 8),
                            TextFormField(
                              controller: _phoneController,
                              keyboardType: TextInputType.phone,
                              inputFormatters: [
                                FilteringTextInputFormatter.digitsOnly,
                                LengthLimitingTextInputFormatter(10),
                              ],
                              decoration: const InputDecoration(
                                labelText: 'Número de celular',
                                prefixText: '+593 ',
                                prefixIcon: Icon(Icons.phone_rounded),
                              ),
                              validator: (value) {
                                final digits = _nationalDigits(value ?? '');
                                if (digits.length != 9 ||
                                    !digits.startsWith('9')) {
                                  return 'Ingresa un celular válido (09XXXXXXXX)';
                                }
                                return null;
                              },
                            ),
                            const SizedBox(height: 16),
                            const Row(
                              children: [
                                IconChip(
                                  icon: Icons.verified_user_outlined,
                                  color: AppColors.secondary,
                                  size: 36,
                                  iconSize: 18,
                                ),
                                SizedBox(width: 12),
                                Expanded(
                                  child: Text(
                                    'Iniciarás sesión con tu rostro: no enviamos códigos por SMS.',
                                    style: TextStyle(
                                      fontSize: 13,
                                      color: AppColors.textMuted,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            const Spacer(),
                            const SizedBox(height: 24),
                            AppButton(
                              label: 'Continuar',
                              icon: Icons.face_retouching_natural,
                              isLoading: authState is AuthDriverLoading,
                              onPressed: () {
                                if (_formKey.currentState!.validate()) {
                                  ref
                                      .read(faceChallengeProvider.notifier)
                                      .start(_e164(_phoneController.text));
                                }
                              },
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// Ecuadorian mobile without the trunk 0: "0991234567" or "991234567" → "991234567".
String _nationalDigits(String input) {
  final digits = input.replaceAll(RegExp(r'\D'), '');
  return digits.startsWith('0') ? digits.substring(1) : digits;
}

/// auth-service expects E.164: +593XXXXXXXXX.
String _e164(String input) => '+593${_nationalDigits(input)}';
