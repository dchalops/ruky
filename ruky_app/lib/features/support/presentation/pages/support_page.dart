import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../../app/theme/app_text_styles.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../../../shared/widgets/app_text_field.dart';
import '../providers/support_provider.dart';
import 'support_tickets_page.dart';

class SupportPage extends ConsumerWidget {
  const SupportPage({super.key});

  static const _faqs = [
    _FAQ(
      question: 'Como reservo un asiento?',
      answer:
          'Busca tu ruta en la pantalla de inicio, selecciona horario y paradas, y confirma tu reserva.',
    ),
    _FAQ(
      question: 'Puedo cancelar mi reserva?',
      answer:
          'Sí, puedes cancelar desde el detalle del viaje antes de que inicie. Se pueden aplicar cargos por cancelación tardía.',
    ),
    _FAQ(
      question: 'Que hago si el conductor no llega?',
      answer:
          'Espera 10 minutos después de la hora programada. Si no llega, la reserva se cancela automáticamente y se devuelve tu pago.',
    ),
    _FAQ(
      question: 'Como funciona el pago en efectivo?',
      answer:
          'Paga directamente al conductor al abordar el vehículo. El monto exacto se muestra en tu reserva.',
    ),
    _FAQ(
      question: 'Puedo cambiar mi parada de subida?',
      answer:
          'No puedes cambiar las paradas después de confirmar la reserva. Cancela y crea una nueva reserva.',
    ),
    _FAQ(
      question: 'Como contacto al conductor?',
      answer:
          'En la pantalla de seguimiento en vivo puedes ver los datos del conductor y su vehículo.',
    ),
  ];

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      appBar: AppBar(title: const Text('Soporte')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text('Preguntas frecuentes', style: AppTextStyles.titleLarge),
          const SizedBox(height: 12),
          ..._faqs.map((faq) => Card(
                margin: const EdgeInsets.only(bottom: 8),
                child: ExpansionTile(
                  title: Text(faq.question, style: AppTextStyles.titleMedium),
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
                      child: Text(faq.answer, style: AppTextStyles.bodyMedium),
                    ),
                  ],
                ),
              )),
          const SizedBox(height: 24),
          Text('Necesitas mas ayuda?', style: AppTextStyles.titleLarge),
          const SizedBox(height: 12),
          AppButton(
            label: 'Contactar soporte',
            icon: Icons.chat_bubble_outline,
            onPressed: () => _showTicketForm(context, ref),
          ),
          const SizedBox(height: 12),
          AppButton(
            label: 'Ver mis tickets',
            variant: AppButtonVariant.secondary,
            icon: Icons.list_alt,
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute<void>(
                builder: (_) => const SupportTicketsPage(),
              ),
            ),
          ),
        ],
      ),
    );
  }

  void _showTicketForm(BuildContext context, WidgetRef ref) {
    final subjectCtrl = TextEditingController();
    final bodyCtrl = TextEditingController();

    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (ctx) => Padding(
        padding: EdgeInsets.fromLTRB(
          24,
          24,
          24,
          MediaQuery.of(ctx).viewInsets.bottom + 24,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('Nuevo ticket', style: AppTextStyles.titleLarge),
            const SizedBox(height: 16),
            AppTextField(
              label: 'Asunto',
              controller: subjectCtrl,
              maxLength: 200,
              textInputAction: TextInputAction.next,
            ),
            const SizedBox(height: 12),
            AppTextField(
              label: 'Descripcion',
              controller: bodyCtrl,
              hint: 'Describe tu problema...',
              keyboardType: TextInputType.multiline,
            ),
            const SizedBox(height: 16),
            AppButton(
              label: 'Enviar',
              onPressed: () async {
                final subject = subjectCtrl.text.trim();
                if (subject.isEmpty) return;
                Navigator.pop(ctx);
                try {
                  await ref.read(supportRemoteDatasourceProvider).createTicket(
                        subject: subject,
                        body: bodyCtrl.text.trim(),
                      );
                  ref.invalidate(myTicketsProvider);
                  if (context.mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(content: Text('Ticket enviado')),
                    );
                  }
                } on Exception catch (e) {
                  if (context.mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      SnackBar(content: Text(supportErrorMessage(e))),
                    );
                  }
                }
              },
            ),
          ],
        ),
      ),
    );
  }
}

class _FAQ {
  const _FAQ({required this.question, required this.answer});
  final String question;
  final String answer;
}
