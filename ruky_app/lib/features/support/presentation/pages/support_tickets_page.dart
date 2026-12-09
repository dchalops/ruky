import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../shared/widgets/empty_state.dart';
import '../../../../shared/widgets/error_state.dart';
import '../../domain/entities/support_ticket.dart';
import '../providers/support_provider.dart';
import 'support_ticket_detail_page.dart';

/// "Mis tickets": the caller's support tickets, newest first.
///
/// Opened with `Navigator.push` from `SupportPage` (no GoRouter entry needed).
class SupportTicketsPage extends ConsumerWidget {
  const SupportTicketsPage({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final ticketsAsync = ref.watch(myTicketsProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('Mis tickets')),
      body: ticketsAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (error, _) => ErrorState(
          message: supportErrorMessage(error),
          onRetry: () => ref.invalidate(myTicketsProvider),
        ),
        data: (tickets) {
          if (tickets.isEmpty) {
            return const EmptyState(
              icon: Icons.support_agent,
              message: 'Aún no has creado tickets de soporte',
            );
          }
          return RefreshIndicator(
            onRefresh: () async => ref.invalidate(myTicketsProvider),
            child: ListView.separated(
              padding: const EdgeInsets.all(16),
              itemCount: tickets.length,
              separatorBuilder: (_, __) => const SizedBox(height: 8),
              itemBuilder: (context, index) =>
                  _TicketTile(ticket: tickets[index]),
            ),
          );
        },
      ),
    );
  }
}

class _TicketTile extends ConsumerWidget {
  const _TicketTile({required this.ticket});

  final SupportTicket ticket;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final date = DateFormat('dd/MM/yyyy HH:mm')
        .format((ticket.lastMessageAt ?? ticket.createdAt).toLocal());

    return Card(
      margin: EdgeInsets.zero,
      child: ListTile(
        title: Text(
          ticket.subject,
          style: AppTextStyles.titleMedium,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
        subtitle: Text(
          '$date · ${ticket.messageCount} mensajes',
          style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey500),
        ),
        trailing: TicketStatusChip(ticket: ticket),
        onTap: () async {
          await Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (_) => SupportTicketDetailPage(ticketId: ticket.id),
            ),
          );
          ref.invalidate(myTicketsProvider);
        },
      ),
    );
  }
}

class TicketStatusChip extends StatelessWidget {
  const TicketStatusChip({required this.ticket, super.key});

  final SupportTicket ticket;

  @override
  Widget build(BuildContext context) {
    final color = switch (ticket.status) {
      'OPEN' => AppColors.warning,
      'IN_REVIEW' => AppColors.primary,
      _ => AppColors.grey500,
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.15),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Text(
        ticket.statusLabel,
        style: AppTextStyles.bodySmall.copyWith(color: color),
      ),
    );
  }
}
