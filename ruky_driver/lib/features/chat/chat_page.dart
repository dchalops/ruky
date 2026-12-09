import 'dart:async';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/di/providers.dart';
import '../../app/theme/app_colors.dart';

class ChatMessage {
  const ChatMessage({
    required this.id,
    required this.mine,
    required this.body,
    required this.createdAt,
    required this.read,
  });

  final String id;
  final bool mine;
  final String body;
  final DateTime createdAt;
  final bool read;

  factory ChatMessage.fromJson(Map<String, dynamic> j) => ChatMessage(
        id: j['id'] as String,
        mine: j['mine'] as bool? ?? false,
        body: j['body'] as String? ?? '',
        createdAt: DateTime.tryParse(j['createdAt'] as String? ?? '') ??
            DateTime.now(),
        read: j['read'] as bool? ?? false,
      );
}

/// Driver ↔ passenger chat of one trip (notification-service
/// `/api/v1/chat/{ride|booking}/:id/messages`). Polls every 4 s while open.
class ChatPage extends ConsumerStatefulWidget {
  const ChatPage({
    required this.kind,
    required this.tripId,
    this.title = 'Chat con el pasajero',
    this.quickReplies = const [
      'Ya llegué',
      'Estoy en camino',
      'Llego en 5 minutos',
      '¿Dónde estás?'
    ],
    super.key,
  });

  /// ride | booking
  final String kind;
  final String tripId;
  final String title;
  final List<String> quickReplies;

  @override
  ConsumerState<ChatPage> createState() => _ChatPageState();
}

class _ChatPageState extends ConsumerState<ChatPage> {
  final _input = TextEditingController();
  final _scroll = ScrollController();
  final _messages = <ChatMessage>[];
  Timer? _poll;
  bool _canWrite = true;
  bool _loading = true;
  bool _sending = false;
  String? _error;

  String get _path => '/api/v1/chat/${widget.kind}/${widget.tripId}/messages';

  @override
  void initState() {
    super.initState();
    _load();
    _poll = Timer.periodic(const Duration(seconds: 4), (_) => _load());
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
      final after = _messages.isEmpty
          ? null
          : _messages.last.createdAt.toUtc().toIso8601String();
      final res = await ref.read(dioProvider).get<Map<String, dynamic>>(
        _path,
        queryParameters: {if (after != null) 'after': after},
      );
      final fresh = [
        for (final m in (res.data?['data'] as List? ?? const [])
            .cast<Map<String, dynamic>>())
          ChatMessage.fromJson(m),
      ];
      if (!mounted) return;
      final known = _messages.map((m) => m.id).toSet();
      setState(() {
        _messages.addAll(fresh.where((m) => !known.contains(m.id)));
        _canWrite = res.data?['canWrite'] as bool? ?? false;
        _loading = false;
        _error = null;
      });
      if (fresh.isNotEmpty) _toBottom();
    } on DioException catch (e) {
      if (!mounted) return;
      final data = e.response?.data;
      setState(() {
        _loading = false;
        _error = data is Map && data['detail'] is String
            ? data['detail'] as String
            : 'No se pudo cargar el chat';
      });
    }
  }

  void _toBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) {
        _scroll.animateTo(
          _scroll.position.maxScrollExtent,
          duration: const Duration(milliseconds: 250),
          curve: Curves.easeOut,
        );
      }
    });
  }

  Future<void> _send(String text) async {
    final body = text.trim();
    if (body.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      final res = await ref
          .read(dioProvider)
          .post<Map<String, dynamic>>(_path, data: {'body': body});
      _input.clear();
      if (!mounted) return;
      setState(() => _messages.add(ChatMessage.fromJson(res.data!)));
      _toBottom();
    } on DioException catch (e) {
      if (!mounted) return;
      final data = e.response?.data;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            data is Map && data['detail'] is String
                ? data['detail'] as String
                : 'No se pudo enviar',
          ),
        ),
      );
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  String _time(DateTime utc) {
    final q = utc.toUtc().subtract(const Duration(hours: 5));
    return '${q.hour.toString().padLeft(2, '0')}:${q.minute.toString().padLeft(2, '0')}';
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: Column(
        children: [
          Expanded(
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : _error != null && _messages.isEmpty
                    ? Center(child: Text(_error!))
                    : _messages.isEmpty
                        ? const Center(
                            child: Padding(
                              padding: EdgeInsets.all(32),
                              child: Text(
                                'Escribe para coordinar el punto de encuentro. '
                                'No compartas datos bancarios por el chat.',
                                textAlign: TextAlign.center,
                              ),
                            ),
                          )
                        : ListView.builder(
                            controller: _scroll,
                            padding: const EdgeInsets.all(12),
                            itemCount: _messages.length,
                            itemBuilder: (_, i) {
                              final m = _messages[i];
                              return Align(
                                alignment: m.mine
                                    ? Alignment.centerRight
                                    : Alignment.centerLeft,
                                child: Container(
                                  constraints: BoxConstraints(
                                    maxWidth:
                                        MediaQuery.sizeOf(context).width * 0.75,
                                  ),
                                  margin:
                                      const EdgeInsets.symmetric(vertical: 3),
                                  padding:
                                      const EdgeInsets.fromLTRB(12, 8, 12, 6),
                                  decoration: BoxDecoration(
                                    color: m.mine
                                        ? AppColors.primary
                                        : AppColors.white,
                                    borderRadius: BorderRadius.circular(14),
                                    boxShadow: const [
                                      BoxShadow(
                                          color: Color(0x14000000),
                                          blurRadius: 4,
                                          offset: Offset(0, 1)),
                                    ],
                                  ),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.end,
                                    children: [
                                      Text(
                                        m.body,
                                        style: TextStyle(
                                            color: m.mine
                                                ? AppColors.white
                                                : AppColors.textStrong),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        '${_time(m.createdAt)}${m.mine && m.read ? ' · Leído' : ''}',
                                        style: TextStyle(
                                          fontSize: 10.5,
                                          color: m.mine
                                              ? AppColors.white
                                                  .withValues(alpha: 0.8)
                                              : AppColors.textMuted,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              );
                            },
                          ),
          ),
          if (!_canWrite && !_loading)
            const Padding(
              padding: EdgeInsets.all(12),
              child: Text('El chat se cierra cuando el viaje termina.',
                  textAlign: TextAlign.center),
            )
          else
            SafeArea(
              top: false,
              child: Column(
                children: [
                  SizedBox(
                    height: 44,
                    child: ListView(
                      scrollDirection: Axis.horizontal,
                      padding: const EdgeInsets.symmetric(horizontal: 8),
                      children: [
                        for (final q in widget.quickReplies)
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 4),
                            child: ActionChip(
                                label: Text(q), onPressed: () => _send(q)),
                          ),
                      ],
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(12, 4, 8, 8),
                    child: Row(
                      children: [
                        Expanded(
                          child: TextField(
                            controller: _input,
                            maxLength: 500,
                            minLines: 1,
                            maxLines: 4,
                            textCapitalization: TextCapitalization.sentences,
                            decoration: const InputDecoration(
                              hintText: 'Escribe un mensaje…',
                              counterText: '',
                              border: OutlineInputBorder(),
                              isDense: true,
                            ),
                            onSubmitted: _send,
                          ),
                        ),
                        IconButton(
                          tooltip: 'Enviar',
                          onPressed: _sending ? null : () => _send(_input.text),
                          icon: _sending
                              ? const SizedBox(
                                  width: 20,
                                  height: 20,
                                  child:
                                      CircularProgressIndicator(strokeWidth: 2),
                                )
                              : const Icon(Icons.send,
                                  color: AppColors.primary),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// Circular chat button for the tracking screens.
class ChatButton extends StatelessWidget {
  const ChatButton({required this.onPressed, super.key});

  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return CircleAvatar(
      backgroundColor: AppColors.white,
      child: IconButton(
        tooltip: 'Chat',
        icon: const Icon(Icons.chat_bubble_outline, color: AppColors.primary),
        onPressed: onPressed,
      ),
    );
  }
}
