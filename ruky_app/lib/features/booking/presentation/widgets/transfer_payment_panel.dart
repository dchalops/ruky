import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../data/datasources/booking_remote_datasource.dart';
import '../providers/booking_provider.dart';

/// Proof of a bank-transfer payment: the transfer number and/or a receipt
/// already uploaded to payment-service. At least one is required.
class TransferProof {
  const TransferProof({
    this.reference = '',
    this.receiptId,
    this.fileName,
    this.uploading = false,
  });

  final String reference;
  final String? receiptId;
  final String? fileName;
  final bool uploading;

  bool get isComplete =>
      !uploading && (reference.trim().isNotEmpty || receiptId != null);

  TransferProof copyWith({
    String? reference,
    String? receiptId,
    String? fileName,
    bool? uploading,
    bool clearReceipt = false,
  }) =>
      TransferProof(
        reference: reference ?? this.reference,
        receiptId: clearReceipt ? null : receiptId ?? this.receiptId,
        fileName: clearReceipt ? null : fileName ?? this.fileName,
        uploading: uploading ?? this.uploading,
      );
}

final transferProofProvider =
    StateProvider<TransferProof>((ref) => const TransferProof());

/// Shown under "Transferencia bancaria" in step 4: where to transfer, the
/// transfer number field and the receipt upload (photo or PDF).
class TransferPaymentPanel extends ConsumerStatefulWidget {
  const TransferPaymentPanel({required this.instructions, super.key});

  /// Bank account text configured by staff (panel → Configuración).
  final String? instructions;

  @override
  ConsumerState<TransferPaymentPanel> createState() =>
      _TransferPaymentPanelState();
}

class _TransferPaymentPanelState extends ConsumerState<TransferPaymentPanel> {
  late final _reference =
      TextEditingController(text: ref.read(transferProofProvider).reference);

  @override
  void dispose() {
    _reference.dispose();
    super.dispose();
  }

  Future<void> _pick() async {
    final source = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.photo_camera_outlined),
              title: const Text('Tomar foto del comprobante'),
              onTap: () => Navigator.pop(ctx, 'camera'),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: const Text('Elegir imagen (captura de pantalla)'),
              onTap: () => Navigator.pop(ctx, 'gallery'),
            ),
            ListTile(
              leading: const Icon(Icons.picture_as_pdf_outlined),
              title: const Text('Subir PDF'),
              onTap: () => Navigator.pop(ctx, 'pdf'),
            ),
          ],
        ),
      ),
    );
    if (source == null || !mounted) return;

    String? path;
    String? name;
    try {
      if (source == 'pdf') {
        final result = await FilePicker.platform.pickFiles(
          type: FileType.custom,
          allowedExtensions: const ['pdf', 'jpg', 'jpeg', 'png'],
        );
        path = result?.files.single.path;
        name = result?.files.single.name;
      } else {
        final image = await ImagePicker().pickImage(
          source: source == 'camera' ? ImageSource.camera : ImageSource.gallery,
          maxWidth: 2000,
          imageQuality: 85,
        );
        path = image?.path;
        name = image?.name;
      }
    } on Exception {
      _snack('No se pudo abrir el archivo. Intenta de nuevo.');
      return;
    }
    if (path == null || name == null) return;

    final notifier = ref.read(transferProofProvider.notifier);
    notifier.state = notifier.state.copyWith(uploading: true);
    try {
      final receiptId = await ref
          .read(bookingRepositoryProvider)
          .uploadTransferReceipt(path, name);
      notifier.state = notifier.state.copyWith(
        uploading: false,
        receiptId: receiptId,
        fileName: name,
      );
    } on Exception catch (e) {
      notifier.state = notifier.state.copyWith(uploading: false);
      _snack(bookingErrorMessage(e));
    }
  }

  void _snack(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    final proof = ref.watch(transferProofProvider);
    final instructions = widget.instructions?.trim();
    return Container(
      margin: const EdgeInsets.fromLTRB(4, 4, 4, 8),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppColors.infoContainer.withValues(alpha: 0.5),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppColors.info.withValues(alpha: 0.25)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('1. Transfiere el valor a esta cuenta',
              style: AppTextStyles.titleMedium),
          const SizedBox(height: 6),
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: SelectableText(
                  instructions?.isNotEmpty == true
                      ? instructions!
                      : 'La cuenta bancaria aún no está configurada. Consulta en Soporte.',
                  style: AppTextStyles.bodyMedium,
                ),
              ),
              if (instructions?.isNotEmpty == true)
                IconButton(
                  tooltip: 'Copiar datos de la cuenta',
                  icon: const Icon(Icons.copy, size: 18),
                  onPressed: () {
                    Clipboard.setData(ClipboardData(text: instructions!));
                    _snack('Datos de la cuenta copiados');
                  },
                ),
            ],
          ),
          const SizedBox(height: 12),
          Text('2. Registra tu pago', style: AppTextStyles.titleMedium),
          const SizedBox(height: 2),
          Text(
            'Ingresa el número de la transferencia, sube el comprobante, o ambos.',
            style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey700),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _reference,
            maxLength: 60,
            textInputAction: TextInputAction.done,
            decoration: const InputDecoration(
              labelText: 'Número de transferencia / comprobante',
              hintText: 'Ej.: 0012345678',
              prefixIcon: Icon(Icons.tag),
              counterText: '',
              border: OutlineInputBorder(),
              isDense: true,
            ),
            onChanged: (v) {
              final n = ref.read(transferProofProvider.notifier);
              n.state = n.state.copyWith(reference: v);
            },
          ),
          const SizedBox(height: 10),
          if (proof.uploading)
            const Row(
              children: [
                SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2)),
                SizedBox(width: 10),
                Text('Subiendo comprobante…'),
              ],
            )
          else if (proof.receiptId != null)
            Row(
              children: [
                const Icon(Icons.check_circle,
                    color: AppColors.success, size: 20),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Comprobante cargado: ${proof.fileName ?? ''}',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                TextButton(onPressed: _pick, child: const Text('Cambiar')),
                IconButton(
                  tooltip: 'Quitar comprobante',
                  icon: const Icon(Icons.close, size: 18),
                  onPressed: () {
                    final n = ref.read(transferProofProvider.notifier);
                    n.state = n.state.copyWith(clearReceipt: true);
                  },
                ),
              ],
            )
          else
            OutlinedButton.icon(
              onPressed: _pick,
              icon: const Icon(Icons.upload_file),
              label: const Text('Subir comprobante (foto o PDF)'),
            ),
          const SizedBox(height: 8),
          Text(
            'Tu asiento queda reservado de inmediato. Verificaremos la transferencia; '
            'si no la recibimos, la reserva se cancela y te avisamos.',
            style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey700),
          ),
        ],
      ),
    );
  }
}
