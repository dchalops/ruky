import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../../../app/di/providers.dart';
import '../../../auth/domain/entities/user.dart';
import '../../../auth/presentation/providers/auth_provider.dart';
import '../../data/datasources/profile_remote_datasource.dart';

final profileRemoteProvider = Provider<ProfileRemoteDatasource>((ref) {
  return ProfileRemoteDatasource(ref.watch(dioProvider));
});

// ── Current user profile ──

final currentUserProvider =
    FutureProvider.autoDispose<User>((ref) async {
  final repo = ref.watch(authRepositoryProvider);
  return repo.getProfile();
});

// ── Edit profile ──

sealed class EditProfileState {
  const EditProfileState();
}

class EditProfileIdle extends EditProfileState {
  const EditProfileIdle();
}

class EditProfileLoading extends EditProfileState {
  const EditProfileLoading();
}

class EditProfileSuccess extends EditProfileState {
  const EditProfileSuccess();
}

class EditProfileError extends EditProfileState {
  const EditProfileError(this.message);
  final String message;
}

final editProfileProvider =
    StateNotifierProvider.autoDispose<EditProfileNotifier, EditProfileState>(
        (ref) {
  return EditProfileNotifier(ref.watch(profileRemoteProvider));
});

class EditProfileNotifier extends StateNotifier<EditProfileState> {
  EditProfileNotifier(this._remote) : super(const EditProfileIdle());

  final ProfileRemoteDatasource _remote;

  Future<void> update({
    required String firstName,
    required String lastName,
    String? email,
    String? bloodType,
    String? birthday,
  }) async {
    state = const EditProfileLoading();
    try {
      await _remote.updateProfile(
        firstName: firstName,
        lastName: lastName,
        email: email,
        bloodType: bloodType,
        birthday: birthday,
      );
      state = const EditProfileSuccess();
    } on Exception catch (e) {
      state = EditProfileError(e.toString());
    }
  }

  Future<void> uploadAvatar(XFile image) async {
    state = const EditProfileLoading();
    try {
      await _remote.uploadAvatar(image);
      state = const EditProfileSuccess();
    } on Exception catch (e) {
      state = EditProfileError(e.toString());
    }
  }

  Future<void> deleteAccount() async {
    state = const EditProfileLoading();
    try {
      await _remote.deleteAccount();
      state = const EditProfileSuccess();
    } on Exception catch (e) {
      state = EditProfileError(e.toString());
    }
  }
}
