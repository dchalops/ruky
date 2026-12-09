import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../../../shared/widgets/app_text_field.dart';
import '../../../../shared/widgets/blood_type_picker.dart';
import '../../../../shared/widgets/birthday_picker.dart';
import '../providers/profile_provider.dart';

class EditProfilePage extends ConsumerStatefulWidget {
  const EditProfilePage({super.key});

  @override
  ConsumerState<EditProfilePage> createState() => _EditProfilePageState();
}

class _EditProfilePageState extends ConsumerState<EditProfilePage> {
  final _firstNameController = TextEditingController();
  final _lastNameController = TextEditingController();
  final _emailController = TextEditingController();
  String? _firstNameError;
  String? _lastNameError;
  String? _bloodType;
  String? _birthday;
  bool _initialized = false;

  @override
  void dispose() {
    _firstNameController.dispose();
    _lastNameController.dispose();
    _emailController.dispose();
    super.dispose();
  }

  bool _validate() {
    final l10n = AppLocalizations.of(context)!;
    var valid = true;
    if (_firstNameController.text.trim().isEmpty) {
      _firstNameError = l10n.requiredField;
      valid = false;
    } else {
      _firstNameError = null;
    }
    if (_lastNameController.text.trim().isEmpty) {
      _lastNameError = l10n.requiredField;
      valid = false;
    } else {
      _lastNameError = null;
    }
    setState(() {});
    return valid;
  }

  Future<void> _pickAvatar() async {
    final picker = ImagePicker();
    final image = await picker.pickImage(
      source: ImageSource.gallery,
      maxWidth: 512,
      maxHeight: 512,
      imageQuality: 80,
    );
    if (image != null) {
      await ref.read(editProfileProvider.notifier).uploadAvatar(image);
    }
  }

  Future<void> _submit() async {
    if (!_validate()) return;
    await ref.read(editProfileProvider.notifier).update(
          firstName: _firstNameController.text.trim(),
          lastName: _lastNameController.text.trim(),
          email: _emailController.text.trim().isEmpty
              ? null
              : _emailController.text.trim(),
          bloodType: _bloodType,
          birthday: _birthday,
        );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final userAsync = ref.watch(currentUserProvider);
    final editState = ref.watch(editProfileProvider);

    // Pre-fill fields once
    userAsync.whenData((user) {
      if (!_initialized) {
        _firstNameController.text = user.firstName ?? '';
        _lastNameController.text = user.lastName ?? '';
        _emailController.text = user.email ?? '';
        _bloodType = user.bloodType;
        _birthday = user.birthday;
        _initialized = true;
      }
    });

    ref.listen<EditProfileState>(editProfileProvider, (_, next) {
      if (next is EditProfileSuccess) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Perfil actualizado')),
        );
        ref.invalidate(currentUserProvider);
        context.pop();
      } else if (next is EditProfileError) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(next.message)),
        );
      }
    });

    return Scaffold(
      appBar: AppBar(title: Text(l10n.editProfile)),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            // Avatar
            Center(
              child: GestureDetector(
                onTap: _pickAvatar,
                child: const Stack(
                  children: [
                    CircleAvatar(
                      radius: 48,
                      backgroundColor: AppColors.grey200,
                      child: Icon(Icons.person,
                          size: 48, color: AppColors.grey500),
                    ),
                    Positioned(
                      bottom: 0,
                      right: 0,
                      child: CircleAvatar(
                        radius: 16,
                        backgroundColor: AppColors.primary,
                        child: Icon(Icons.camera_alt,
                            size: 16, color: AppColors.white),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 24),
            AppTextField(
              label: l10n.firstName,
              controller: _firstNameController,
              errorText: _firstNameError,
              textInputAction: TextInputAction.next,
            ),
            const SizedBox(height: 16),
            AppTextField(
              label: l10n.lastName,
              controller: _lastNameController,
              errorText: _lastNameError,
              textInputAction: TextInputAction.next,
            ),
            const SizedBox(height: 16),
            AppTextField(
              label: l10n.email,
              controller: _emailController,
              hint: 'opcional',
              keyboardType: TextInputType.emailAddress,
              textInputAction: TextInputAction.done,
            ),
            const SizedBox(height: 20),
            BirthdayPicker(
              value: _birthday,
              onChanged: (v) => setState(() => _birthday = v),
            ),
            const SizedBox(height: 20),
            BloodTypePicker(
              value: _bloodType,
              onChanged: (v) => setState(() => _bloodType = v),
            ),
            const SizedBox(height: 12),
            OutlinedButton.icon(
              onPressed: () => context.push('/profile/emergency-contacts'),
              icon: const Icon(Icons.emergency_outlined),
              label: const Text('Contactos de emergencia'),
            ),
            const SizedBox(height: 28),
            AppButton(
              label: l10n.save,
              isLoading: editState is EditProfileLoading,
              onPressed: _submit,
            ),
          ],
        ),
      ),
    );
  }
}
