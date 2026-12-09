import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../shared/widgets/error_state.dart';
import '../../domain/entities/support_ticket.dart';
import '../providers/support_provider.dart';
import 'support_tickets_page.dart';

/// Conversation of one support ticket, with a reply box while not CLOSED.
class SupportTicketDetailPage extends ConsumerStatefulWidget {
  const SupportTicketDetailPage({required this.ticketId, super.key});

  final String ticketId;

  @override
  ConsumerState<SupportTicketDetailPage> createState() =>
      _SupportTicketDetailPageState();
}

class _SupportTicketDetailPageState
    extends ConsumerState<SupportTicketDetailPage> {
  final _replyCtrl = TextEditingController();
  bool _sending = false;

  @override
  void dispose() {
    _replyCtrl.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final content = _replyCtrl.text.trim();
    if (content.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      await ref
          .read(supportRemoteDatasourceProvider)
          .addMessage(widget.ticketId, content);
      _replyCtrl.clear();
      ref.invalidate(ticketDetailProvider(widget.ticketId));
    } on Exception catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(supportErrorMessage(e))),
        );
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final ticketAsync = ref.watch(ticketDetailProvider(widget.ticketId));

    return Scaffold(
      appBar: AppBar(title: const Text('Ticket de soporte')),
      body: ticketAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, _) => ErrorState(
          message: supportErrorMessage(error),
          onRetry: () => ref.invalidate(ticketDetailProvider(widget.ticketId)),
        ),
        data: (ticket) => Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      ticket.subject,
                      style: AppTextStyles.titleLarge,
                    ),
                  ),
                  const SizedBox(width: 8),
                  TicketStatusChip(ticket: ticket),
                ],
              ),
            ),
            const Divider(height: 1),
            Expanded(
              child: ticket.messages.isEmpty
                  ? Center(
                      child: Text(
                        'Sin mensajes todavía',
                        style: AppTextStyles.bodyMedium
                            .copyWith(color: AppColors.grey500),
                      ),
                    )
                  : RefreshIndicator(
                      onRefresh: () async => ref
                          .invalidate(ticketDetailProvider(widget.ticketId)),
                      child: ListView.builder(
                        padding: const EdgeInsets.all(16),
                        itemCount: ticket.messages.length,
                        itemBuilder: (context, index) =>
                            _MessageBubble(message: ticket.messages[index]),
                      ),
                    ),
            ),
            if (ticket.isClosed)
              SafeArea(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Text(
                    'Este ticket está cerrado. Si necesitas más ayuda, crea uno nuevo.',
                    style: AppTextStyles.bodySmall
                        .copyWith(color: AppColors.grey700),
                    textAlign: TextAlign.center,
                  ),
                ),
              )
            else
              SafeArea(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 8, 8, 8),
                  child: Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _replyCtrl,
                          minLines: 1,
                          maxLines: 4,
                          maxLength: 5000,
                          textCapitalization: TextCapitalization.sentences,
                          decoration: const InputDecoration(
                            hintText: 'Escribe un mensaje...',
                            counterText: '',
                          ),
                        ),
                      ),
                      IconButton(
                        icon: _sending
                            ? const SizedBox(
                                width: 20,
                                height: 20,
                                child:
                                    CircularProgressIndicator(strokeWidth: 2),
                              )
                            : const Icon(Icons.send),
                        color: AppColors.primary,
                        onPressed: _sending ? null : _send,
                      ),
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

class _MessageBubble extends StatelessWidget {
  const _MessageBubble({required this.message});

  final SupportMessage message;

  @override
  Widget build(BuildContext context) {
    final fromStaff = message.isFromStaff;
    final time =
        DateFormat('dd/MM HH:mm').format(message.createdAt.toLocal());

    return Align(
      alignment: fromStaff ? Alignment.centerLeft : Alignment.centerRight,
      child: Container(
        margin: const EdgeInsets.only(bottom: 8),
        padding: const EdgeInsets.all(12),
        constraints: BoxConstraints(
          maxWidth: MediaQuery.of(context).size.width * 0.78,
        ),
        decoration: BoxDecoration(
          color: fromStaff
              ? AppColors.grey100
              : AppColors.primary.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              fromStaff ? message.senderName : 'Tú',
              style: AppTextStyles.labelLarge,
            ),
            const SizedBox(height: 4),
            Text(message.content, style: AppTextStyles.bodyMedium),
            const SizedBox(height: 4),
            Text(
              time,
              style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey500),
            ),
          ],
        ),
      ),
    );
  }
}
