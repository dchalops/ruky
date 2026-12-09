import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../domain/entities/driver_document.dart';
import '../providers/documents_provider.dart';

class DocumentUploadPage extends ConsumerWidget {
  const DocumentUploadPage({super.key});

  static const _documentTypes = DriverDocument.requiredTypes;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final docsAsync = ref.watch(documentsProvider);
    final uploadState = ref.watch(uploadDocumentProvider);
    final required = ref.watch(requiredDocumentTypesProvider).valueOrNull ??
        DriverDocument.requiredTypes;
    // Required documents first, then the optional ones.
    final types = [
      ..._documentTypes.where(required.contains),
      ..._documentTypes.where((t) => !required.contains(t)),
    ];

    return Scaffold(
      appBar: AppBar(title: const Text('Documentos')),
      body: docsAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text('Error: $e'),
              const SizedBox(height: 16),
              ElevatedButton(
                onPressed: () => ref.invalidate(documentsProvider),
                child: const Text('Reintentar'),
              ),
            ],
          ),
        ),
        data: (docs) {
          // Map existing docs by type
          final docMap = {for (final d in docs) d.type: d};

          return ListView.builder(
            padding: const EdgeInsets.all(16),
            itemCount: types.length,
            itemBuilder: (context, index) {
              final type = types[index];
              final doc = docMap[type];

              return _DocumentCard(
                type: type,
                document: doc,
                isRequired: required.contains(type),
                isUploading: uploadState is AsyncLoading,
                onUpload: () => _pickAndUpload(context, ref, type),
              );
            },
          );
        },
      ),
    );
  }

  Future<void> _pickAndUpload(
    BuildContext context,
    WidgetRef ref,
    String type,
  ) async {
    final picker = ImagePicker();
    final image = await picker.pickImage(
      source: ImageSource.camera,
      maxWidth: 1024,
      maxHeight: 1024,
      imageQuality: 80,
    );

    if (image == null) return;

    final file = File(image.path);
    final sizeBytes = await file.length();

    // Max 5MB
    if (sizeBytes > 5 * 1024 * 1024) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('La imagen no debe superar 5MB')),
        );
      }
      return;
    }

    final success = await ref.read(uploadDocumentProvider.notifier).upload(
          type: type,
          filePath: image.path,
        );

    if (context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            success ? 'Documento subido correctamente' : 'Error al subir',
          ),
        ),
      );
    }
  }
}

class _DocumentCard extends StatelessWidget {
  const _DocumentCard({
    required this.type,
    required this.document,
    required this.isRequired,
    required this.isUploading,
    required this.onUpload,
  });

  final String type;
  final DriverDocument? document;

  /// Required for approval; otherwise optional.
  final bool isRequired;
  final bool isUploading;
  final VoidCallback onUpload;

  @override
  Widget build(BuildContext context) {
    final doc = document;
    final status = doc?.status ?? 'NOT_UPLOADED';
    final typeName = doc?.typeName ?? _typeNameFallback(type);

    final (icon, color) = switch (status) {
      'APPROVED' => (Icons.check_circle, Colors.green),
      'PENDING' => (Icons.hourglass_top, Colors.orange),
      'REJECTED' => (Icons.cancel, Colors.red),
      'EXPIRED' => (Icons.warning, Colors.orange),
      _ => (Icons.upload_file, Colors.grey),
    };

    final statusText = switch (status) {
      'APPROVED' => 'Aprobado',
      'PENDING' => 'En revisión',
      'REJECTED' => 'Rechazado',
      'EXPIRED' => 'Expirado',
      _ => 'No subido',
    };

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: ListTile(
        leading: Icon(icon, color: color, size: 32),
        title: Text(typeName),
        subtitle: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              isRequired ? 'Obligatorio' : 'Opcional',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: isRequired ? Colors.red[700] : Colors.grey[600],
              ),
            ),
            Text(statusText, style: TextStyle(color: color)),
            if (doc?.rejectionReason != null)
              Text(
                doc!.rejectionReason!,
                style: TextStyle(color: Colors.red[300], fontSize: 12),
              ),
          ],
        ),
        trailing: (status != 'APPROVED' && status != 'PENDING')
            ? isUploading
                ? const SizedBox(
                    width: 24,
                    height: 24,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : IconButton(
                    icon: const Icon(Icons.camera_alt),
                    onPressed: onUpload,
                  )
            : null,
      ),
    );
  }

  String _typeNameFallback(String type) {
    return switch (type) {
      'LICENSE' => 'Licencia de conducir',
      'ID_CARD' => 'Cédula de identidad',
      'VEHICLE_REGISTRATION' => 'Matrícula vehicular',
      'INSURANCE' => 'Seguro vehicular',
      'CRIMINAL_RECORD' => 'Antecedentes penales',
      'PHOTO' => 'Foto de perfil',
      _ => type,
    };
  }
}
