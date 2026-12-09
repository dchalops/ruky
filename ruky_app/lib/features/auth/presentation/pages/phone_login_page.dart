import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../core/constants/app_constants.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../../../shared/widgets/app_text_field.dart';
import '../../../../shared/widgets/gradient_header.dart';
import '../../../../shared/widgets/server_settings_dialog.dart';
import '../providers/auth_provider.dart';

class PhoneLoginPage extends ConsumerStatefulWidget {
  const PhoneLoginPage({super.key});

  @override
  ConsumerState<PhoneLoginPage> createState() => _PhoneLoginPageState();
}

class _PhoneLoginPageState extends ConsumerState<PhoneLoginPage> {
  final _phoneController = TextEditingController();
  String? _phoneError;

  @override
  void dispose() {
    _phoneController.dispose();
    super.dispose();
  }

  bool _validatePhone() {
    final phone = _phoneController.text.trim();
    if (phone.isEmpty) {
      setState(() => _phoneError = AppLocalizations.of(context)!.requiredField);
      return false;
    }
    // Ecuador mobile: 09XXXXXXXX (10 digits)
    final regex = RegExp(r'^09\d{8}$');
    if (!regex.hasMatch(phone)) {
      setState(() => _phoneError = AppLocalizations.of(context)!.invalidPhone);
      return false;
    }
    setState(() => _phoneError = null);
    return true;
  }

  Future<void> _submit() async {
    if (!_validatePhone()) return;

    final phone =
        '${AppConstants.countryCode}${_phoneController.text.trim().substring(1)}';
    await ref.read(faceChallengeProvider.notifier).start(phone);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final state = ref.watch(faceChallengeProvider);

    ref.listen<AuthState>(faceChallengeProvider, (_, next) {
      if (next is FaceChallengeReady) {
        context.push('/face', extra: next.challenge);
      } else if (next is AuthError) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(next.message)),
        );
      }
    });

    return Scaffold(
      body: LayoutBuilder(
        builder: (context, constraints) => SingleChildScrollView(
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: constraints.maxHeight),
            child: IntrinsicHeight(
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
                          onLongPress: () => showServerSettingsDialog(context),
                          child: Container(
                            width: 64,
                            height: 64,
                            decoration: BoxDecoration(
                              color: AppColors.white,
                              borderRadius: BorderRadius.circular(20),
                              boxShadow: [
                                BoxShadow(
                                  color: AppColors.primaryDark
                                      .withValues(alpha: 0.3),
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
                        Text(
                          l10n.login,
                          style: AppTextStyles.display
                              .copyWith(color: AppColors.white),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          'Ingresa tu número de celular para continuar',
                          style: AppTextStyles.bodyLarge.copyWith(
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
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const SizedBox(height: 8),
                          AppTextField(
                            label: l10n.phoneHint,
                            controller: _phoneController,
                            hint: l10n.phonePlaceholder,
                            errorText: _phoneError,
                            keyboardType: TextInputType.phone,
                            maxLength: 10,
                            prefix: Text(
                              '${AppConstants.countryCode} ',
                              style: AppTextStyles.bodyLarge.copyWith(
                                color: AppColors.primary,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                            inputFormatters: [
                              FilteringTextInputFormatter.digitsOnly,
                            ],
                            textInputAction: TextInputAction.done,
                            onSubmitted: (_) => _submit(),
                          ),
                          const SizedBox(height: 16),
                          Row(
                            children: [
                              const IconChip(
                                icon: Icons.lock_outline_rounded,
                                color: AppColors.secondary,
                                size: 36,
                                iconSize: 18,
                              ),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Text(
                                  'Iniciarás sesión con tu rostro: no enviamos códigos por SMS.',
                                  style: AppTextStyles.bodySmall.copyWith(
                                    fontSize: 13,
                                    color: Theme.of(context)
                                        .colorScheme
                                        .onSurfaceVariant,
                                  ),
                                ),
                              ),
                            ],
                          ),
                          const Spacer(),
                          const SizedBox(height: 24),
                          AppButton(
                            label: 'Continuar',
                            isLoading: state is AuthLoading,
                            onPressed: _submit,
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
    );
  }
}
