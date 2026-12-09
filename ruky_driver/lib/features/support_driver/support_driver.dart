import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../app/di/providers.dart';
import '../../app/theme/app_colors.dart';

/// Driver ↔ Ruky (admin) conversations: rating-service support tickets,
/// answered by staff in the panel (Soporte).
class SupportTicket {
  const SupportTicket({
    required this.id,
    required this.subject,
    required this.status,
    this.lastMessageAt,
  });

  final String id;
  final String subject;
  final String status;
  final DateTime? lastMessageAt;

  String get statusLabel => switch (status) {
        'OPEN' => 'Abierto',
        'IN_REVIEW' => 'En revisión',
        'RESOLVED' => 'Resuelto',
        'CLOSED' => 'Cerrado',
        _ => status,
      };
}

final driverTicketsProvider =
    FutureProvider.autoDispose<List<SupportTicket>>((ref) async {
  final res = await ref.watch(dioProvider).get<Map<String, dynamic>>(
      '/api/v1/support/tickets',
      queryParameters: {'limit': 50});
  return [
    for (final t in (res.data?['data'] as List? ?? const [])
        .cast<Map<String, dynamic>>())
      SupportTicket(
        id: t['id'] as String,
        subject: t['subject'] as String? ?? '',
        status: t['status'] as String? ?? 'OPEN',
        lastMessageAt: DateTime.tryParse(t['lastMessageAt'] as String? ?? ''),
      ),
  ];
});

const _topics = <String, String>{
  'Pagos y suscripción': 'PAYMENT',
  'Un viaje o un pasajero': 'BOOKING',
  'Mi cuenta o documentos': 'ACCOUNT',
  'Problema con la app': 'APP',
  'Seguridad': 'SAFETY',
  'Otro tema': 'OTHER',
};

/// "Hablar con Ruky": list of conversations + new one.
class SupportTicketsPage extends ConsumerWidget {
  const SupportTicketsPage({super.key});

  Future<void> _new(BuildContext context, WidgetRef ref) async {
    var topic = _topics.keys.first;
    final text = TextEditingController();
    final created = await showDialog<String>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setState) => AlertDialog(
          title: const Text('Nueva conversación'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DropdownButtonFormField<String>(
                value: topic,
                decoration: const InputDecoration(labelText: 'Tema'),
                items: [
                  for (final t in _topics.keys)
                    DropdownMenuItem(value: t, child: Text(t))
                ],
                onChanged: (v) => setState(() => topic = v ?? topic),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: text,
                minLines: 3,
                maxLines: 5,
                maxLength: 1000,
                decoration: const InputDecoration(
                  labelText: 'Escribe tu mensaje',
                  border: OutlineInputBorder(),
                ),
              ),
            ],
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('Cancelar')),
            FilledButton(
              onPressed: () async {
                if (text.text.trim().isEmpty) return;
                try {
                  final res =
                      await ref.read(dioProvider).post<Map<String, dynamic>>(
                    '/api/v1/support/tickets',
                    data: {
                      'subject': topic,
                      'category': _topics[topic],
                      'body': text.text.trim()
                    },
                  );
                  if (ctx.mounted)
                    Navigator.pop(ctx, res.data?['id'] as String?);
                } on DioException {
                  if (ctx.mounted) {
                    ScaffoldMessenger.of(ctx).showSnackBar(
                      const SnackBar(
                          content:
                              Text('No se pudo enviar. Intenta de nuevo.')),
                    );
                  }
                }
              },
              child: const Text('Enviar'),
            ),
          ],
        ),
      ),
    );
    ref.invalidate(driverTicketsProvider);
    if (created != null && context.mounted) context.push('/support/$created');
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final tickets = ref.watch(driverTicketsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Hablar con Ruky')),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _new(context, ref),
        icon: const Icon(Icons.add_comment_outlined),
        label: const Text('Nueva conversación'),
      ),
      body: tickets.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(
          child: TextButton(
            onPressed: () => ref.invalidate(driverTicketsProvider),
            child: const Text('No se pudo cargar. Reintentar'),
          ),
        ),
        data: (list) => list.isEmpty
            ? const Center(
                child: Padding(
                  padding: EdgeInsets.all(32),
                  child: Text(
                    'Escríbenos sobre pagos, tu suscripción, un viaje o cualquier problema. '
                    'La administración de Ruky te responde aquí.',
                    textAlign: TextAlign.center,
                  ),
                ),
              )
            : RefreshIndicator(
                onRefresh: () async => ref.invalidate(driverTicketsProvider),
                child: ListView.separated(
                  padding: const EdgeInsets.only(bottom: 90),
                  itemCount: list.length,
                  separatorBuilder: (_, __) => const Divider(height: 1),
                  itemBuilder: (_, i) {
                    final t = list[i];
                    return ListTile(
                      leading: const CircleAvatar(
                        backgroundColor: AppColors.primaryContainer,
                        child:
                            Icon(Icons.support_agent, color: AppColors.primary),
                      ),
                      title: Text(t.subject),
                      subtitle: Text(t.statusLabel),
                      trailing: const Icon(Icons.chevron_right),
                      onTap: () => context.push('/support/${t.id}'),
                    );
                  },
                ),
              ),
      ),
    );
  }
}

/// One conversation with Ruky (polls every 5 s).
class SupportChatPage extends ConsumerStatefulWidget {
  const SupportChatPage({required this.ticketId, super.key});

  final String ticketId;

  @override
  ConsumerState<SupportChatPage> createState() => _SupportChatPageState();
}

class _SupportChatPageState extends ConsumerState<SupportChatPage> {
  final _input = TextEditingController();
  final _scroll = ScrollController();
  List<Map<String, dynamic>> _messages = const [];
  Timer? _poll;
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    _load();
    _poll = Timer.periodic(const Duration(seconds: 5), (_) => _load());
  }

  @override
  void dispose() {
    _poll?.cancel();
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final res = await ref
          .read(dioProvider)
          .get<dynamic>('/api/v1/support/tickets/${widget.ticketId}/messages');
      final raw = res.data;
      final list = (raw is Map ? raw['data'] : raw) as List? ?? const [];
      if (!mounted) return;
      final grew = list.length != _messages.length;
      setState(() => _messages = list.cast<Map<String, dynamic>>());
      if (grew) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (_scroll.hasClients)
            _scroll.jumpTo(_scroll.position.maxScrollExtent);
        });
      }
    } on DioException {
      // keep the last messages; next poll retries
    }
  }

  Future<void> _send() async {
    final text = _input.text.trim();
    if (text.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      await ref.read(dioProvider).post<dynamic>(
          '/api/v1/support/tickets/${widget.ticketId}/messages',
          data: {'content': text});
      _input.clear();
      await _load();
    } on DioException {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(const SnackBar(content: Text('No se pudo enviar')));
      }
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Ruky · Soporte')),
      body: Column(
        children: [
          Expanded(
            child: ListView.builder(
              controller: _scroll,
              padding: const EdgeInsets.all(12),
              itemCount: _messages.length,
              itemBuilder: (_, i) {
                final m = _messages[i];
                final mine = m['senderRole'] != 'ADMIN';
                return Align(
                  alignment:
                      mine ? Alignment.centerRight : Alignment.centerLeft,
                  child: Container(
                    constraints: BoxConstraints(
                        maxWidth: MediaQuery.sizeOf(context).width * 0.78),
                    margin: const EdgeInsets.symmetric(vertical: 3),
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: mine ? AppColors.primary : AppColors.white,
                      borderRadius: BorderRadius.circular(14),
                      boxShadow: const [
                        BoxShadow(color: Color(0x14000000), blurRadius: 4)
                      ],
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (!mine)
                          Text(
                            m['senderName'] as String? ?? 'Soporte Ruky',
                            style: const TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 12),
                          ),
                        Text(
                          m['content'] as String? ?? '',
                          style: TextStyle(
                              color: mine
                                  ? AppColors.white
                                  : AppColors.textStrong),
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 4, 8, 8),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _input,
                      minLines: 1,
                      maxLines: 4,
                      textCapitalization: TextCapitalization.sentences,
                      decoration: const InputDecoration(
                        hintText: 'Escribe a Ruky…',
                        border: OutlineInputBorder(),
                        isDense: true,
                      ),
                    ),
                  ),
                  IconButton(
                    onPressed: _sending ? null : _send,
                    icon: const Icon(Icons.send, color: AppColors.primary),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
