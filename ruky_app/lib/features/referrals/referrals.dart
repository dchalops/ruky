import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:share_plus/share_plus.dart';

import '../../app/di/providers.dart';
import '../../app/theme/app_colors.dart';
import '../../app/theme/app_text_styles.dart';

/// payment-service `GET /api/v1/payments/referrals/me`.
class ReferralSummary {
  const ReferralSummary({
    required this.code,
    required this.rewardReferrer,
    required this.rewardReferred,
    required this.invitedCount,
    required this.rewardedCount,
    required this.pendingCount,
    required this.earned,
    required this.canUseCode,
    this.usedCode,
    this.usedCodeStatus,
  });

  final String code;
  final double rewardReferrer;
  final double rewardReferred;
  final int invitedCount;
  final int rewardedCount;
  final int pendingCount;
  final double earned;
  final bool canUseCode;
  final String? usedCode;

  /// PENDING | REWARDED
  final String? usedCodeStatus;

  factory ReferralSummary.fromJson(Map<String, dynamic> j) {
    final rewards = j['rewards'] as Map<String, dynamic>? ?? const {};
    final used = j['usedCode'] as Map<String, dynamic>?;
    return ReferralSummary(
      code: j['code'] as String? ?? '',
      rewardReferrer: (rewards['referrer'] as num?)?.toDouble() ?? 0,
      rewardReferred: (rewards['referred'] as num?)?.toDouble() ?? 0,
      invitedCount: (j['invitedCount'] as num?)?.toInt() ?? 0,
      rewardedCount: (j['rewardedCount'] as num?)?.toInt() ?? 0,
      pendingCount: (j['pendingCount'] as num?)?.toInt() ?? 0,
      earned: (j['earned'] as num?)?.toDouble() ?? 0,
      canUseCode: j['canUseCode'] as bool? ?? false,
      usedCode: used?['code'] as String?,
      usedCodeStatus: used?['status'] as String?,
    );
  }
}

final referralSummaryProvider =
    FutureProvider.autoDispose<ReferralSummary>((ref) async {
  final res = await ref
      .watch(dioProvider)
      .get<Map<String, dynamic>>('/api/v1/payments/referrals/me');
  return ReferralSummary.fromJson(res.data!);
});

String _money(double v) => '\$${v.toStringAsFixed(2)}';

String _errorText(Object e) {
  if (e is DioException) {
    final data = e.response?.data;
    if (data is Map && data['detail'] is String)
      return data['detail'] as String;
    if (e.type == DioExceptionType.connectionError ||
        e.type == DioExceptionType.connectionTimeout) {
      return 'Sin conexión. Intenta nuevamente.';
    }
  }
  return 'Ocurrió un error. Intenta nuevamente.';
}

/// Invitation text shared through WhatsApp, SMS, etc.
String referralShareText(ReferralSummary s) {
  final gift = s.rewardReferred > 0
      ? ' y gana ${_money(s.rewardReferred)} de saldo en tu primer viaje'
      : '';
  return 'Te invito a Ruky, rutas compartidas y carreras seguras en Quito. '
      'Descarga la app, regístrate e ingresa mi código ${s.code} en '
      '«Referir a un amigo»$gift.';
}

/// Small pill for the home header: opens «Referir a un amigo».
class ReferFriendButton extends StatelessWidget {
  const ReferFriendButton({required this.onTap, super.key});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Tooltip(
      message: 'Referir a un amigo',
      child: Material(
        color: AppColors.white.withValues(alpha: 0.2),
        borderRadius: BorderRadius.circular(20),
        child: InkWell(
          borderRadius: BorderRadius.circular(20),
          onTap: onTap,
          child: const Padding(
            padding: EdgeInsets.symmetric(horizontal: 10, vertical: 5),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(Icons.card_giftcard_rounded,
                    color: AppColors.white, size: 18),
                SizedBox(width: 4),
                Text(
                  'Invita',
                  style: TextStyle(
                    color: AppColors.white,
                    fontWeight: FontWeight.w700,
                    fontSize: 13,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// «Referir a un amigo»: own code to share, friend's code to enter, stats.
class ReferralsPage extends ConsumerStatefulWidget {
  const ReferralsPage({super.key});

  @override
  ConsumerState<ReferralsPage> createState() => _ReferralsPageState();
}

class _ReferralsPageState extends ConsumerState<ReferralsPage> {
  final _codeInput = TextEditingController();
  bool _redeeming = false;

  @override
  void dispose() {
    _codeInput.dispose();
    super.dispose();
  }

  Future<void> _redeem() async {
    final code = _codeInput.text.trim();
    if (code.isEmpty || _redeeming) return;
    setState(() => _redeeming = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      final res = await ref.read(dioProvider).post<Map<String, dynamic>>(
        '/api/v1/payments/referrals/redeem',
        data: {'code': code},
      );
      _codeInput.clear();
      ref.invalidate(referralSummaryProvider);
      messenger.showSnackBar(
        SnackBar(
          content: Text(res.data?['message'] as String? ?? '¡Código aplicado!'),
          backgroundColor: AppColors.success,
        ),
      );
    } on Object catch (e) {
      messenger.showSnackBar(
        SnackBar(
            content: Text(_errorText(e)), backgroundColor: AppColors.error),
      );
    } finally {
      if (mounted) setState(() => _redeeming = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(referralSummaryProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Referir a un amigo')),
      body: async.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(_errorText(e)),
              TextButton(
                onPressed: () => ref.invalidate(referralSummaryProvider),
                child: const Text('Reintentar'),
              ),
            ],
          ),
        ),
        data: (s) => RefreshIndicator(
          onRefresh: () async => ref.invalidate(referralSummaryProvider),
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              _CodeCard(summary: s),
              const SizedBox(height: 16),
              _HowItWorks(summary: s),
              const SizedBox(height: 16),
              _Stats(summary: s),
              const SizedBox(height: 16),
              if (s.canUseCode)
                Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('¿Te invitó un amigo?',
                            style: AppTextStyles.titleMedium),
                        const SizedBox(height: 4),
                        Text(
                          s.rewardReferred > 0
                              ? 'Ingresa su código antes de tu primer viaje y '
                                  'recibe ${_money(s.rewardReferred)} de saldo a '
                                  'favor al completarlo.'
                              : 'Ingresa su código antes de tu primer viaje.',
                          style: AppTextStyles.bodySmall
                              .copyWith(color: AppColors.grey700),
                        ),
                        const SizedBox(height: 12),
                        Row(
                          children: [
                            Expanded(
                              child: TextField(
                                controller: _codeInput,
                                textCapitalization:
                                    TextCapitalization.characters,
                                maxLength: 12,
                                decoration: const InputDecoration(
                                  hintText: 'Código de tu amigo',
                                  counterText: '',
                                  border: OutlineInputBorder(),
                                  isDense: true,
                                ),
                                onSubmitted: (_) => _redeem(),
                              ),
                            ),
                            const SizedBox(width: 8),
                            FilledButton(
                              onPressed: _redeeming ? null : _redeem,
                              child: _redeeming
                                  ? const SizedBox(
                                      width: 18,
                                      height: 18,
                                      child: CircularProgressIndicator(
                                          strokeWidth: 2),
                                    )
                                  : const Text('Aplicar'),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                )
              else if (s.usedCode != null)
                Card(
                  child: ListTile(
                    leading: const Icon(Icons.redeem_rounded,
                        color: AppColors.success),
                    title: Text('Usaste el código ${s.usedCode}'),
                    subtitle: Text(
                      s.usedCodeStatus == 'REWARDED'
                          ? 'Ya recibiste tu premio de bienvenida.'
                          : 'Recibirás tu premio al completar tu primer viaje.',
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _CodeCard extends StatelessWidget {
  const _CodeCard({required this.summary});

  final ReferralSummary summary;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        gradient: AppColors.primaryGradient,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Row(
            children: [
              Icon(Icons.card_giftcard_rounded, color: AppColors.white),
              SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Invita a tus amigos a Ruky',
                  style: TextStyle(
                    color: AppColors.white,
                    fontWeight: FontWeight.w800,
                    fontSize: 17,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            summary.rewardReferrer > 0
                ? 'Gana ${_money(summary.rewardReferrer)} de saldo a favor por '
                    'cada amigo que complete su primer viaje.'
                : 'Comparte tu código con tus amigos.',
            style: TextStyle(color: AppColors.white.withValues(alpha: 0.9)),
          ),
          const SizedBox(height: 16),
          Text('Tu código',
              style: TextStyle(
                  color: AppColors.white.withValues(alpha: 0.8), fontSize: 12)),
          const SizedBox(height: 4),
          Row(
            children: [
              Expanded(
                child: SelectableText(
                  summary.code,
                  style: const TextStyle(
                    color: AppColors.white,
                    fontSize: 30,
                    fontWeight: FontWeight.w900,
                    letterSpacing: 4,
                  ),
                ),
              ),
              IconButton(
                tooltip: 'Copiar código',
                icon: const Icon(Icons.copy_rounded, color: AppColors.white),
                onPressed: () async {
                  await Clipboard.setData(ClipboardData(text: summary.code));
                  if (context.mounted) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(content: Text('Código copiado')),
                    );
                  }
                },
              ),
            ],
          ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            child: FilledButton.icon(
              style: FilledButton.styleFrom(
                backgroundColor: AppColors.white,
                foregroundColor: AppColors.primary,
                padding: const EdgeInsets.symmetric(vertical: 12),
              ),
              icon: const Icon(Icons.share_rounded),
              label: const Text('Compartir invitación',
                  style: TextStyle(fontWeight: FontWeight.w800)),
              onPressed: () => Share.share(
                referralShareText(summary),
                subject: 'Te invito a Ruky',
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _HowItWorks extends StatelessWidget {
  const _HowItWorks({required this.summary});

  final ReferralSummary summary;

  @override
  Widget build(BuildContext context) {
    Widget step(IconData icon, String text) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              CircleAvatar(
                radius: 16,
                backgroundColor: AppColors.primary.withValues(alpha: 0.1),
                child: Icon(icon, size: 18, color: AppColors.primary),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.only(top: 6),
                  child: Text(text, style: AppTextStyles.bodyMedium),
                ),
              ),
            ],
          ),
        );
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text('¿Cómo funciona?', style: AppTextStyles.titleMedium),
            const SizedBox(height: 6),
            step(Icons.share_rounded,
                'Comparte tu código con un amigo que aún no use Ruky.'),
            step(Icons.person_add_alt_1_rounded,
                'Tu amigo se registra e ingresa tu código antes de su primer viaje.'),
            step(
              Icons.account_balance_wallet_rounded,
              summary.rewardReferred > 0
                  ? 'Cuando complete su primer viaje, tú recibes '
                      '${_money(summary.rewardReferrer)} y tu amigo '
                      '${_money(summary.rewardReferred)} de saldo a favor.'
                  : 'Cuando complete su primer viaje, recibes '
                      '${_money(summary.rewardReferrer)} de saldo a favor.',
            ),
            const SizedBox(height: 4),
            Text(
              'El saldo se usa para pagar reservas de rutas compartidas y '
              'vence según las reglas de «Mi saldo».',
              style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey500),
            ),
          ],
        ),
      ),
    );
  }
}

class _Stats extends StatelessWidget {
  const _Stats({required this.summary});

  final ReferralSummary summary;

  @override
  Widget build(BuildContext context) {
    Widget tile(String value, String label) => Expanded(
          child: Column(
            children: [
              Text(value,
                  style: AppTextStyles.titleLarge
                      .copyWith(fontWeight: FontWeight.w800)),
              const SizedBox(height: 2),
              Text(label,
                  textAlign: TextAlign.center,
                  style: AppTextStyles.bodySmall
                      .copyWith(color: AppColors.grey700)),
            ],
          ),
        );
    return Card(
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 16, horizontal: 8),
        child: Column(
          children: [
            Row(
              children: [
                tile('${summary.invitedCount}', 'Amigos que usaron tu código'),
                tile('${summary.rewardedCount}', 'Completaron su primer viaje'),
                tile(_money(summary.earned), 'Ganado'),
              ],
            ),
            if (summary.pendingCount > 0) ...[
              const SizedBox(height: 10),
              Text(
                '${summary.pendingCount} ${summary.pendingCount == 1 ? 'amigo aún no completa' : 'amigos aún no completan'} su primer viaje.',
                style:
                    AppTextStyles.bodySmall.copyWith(color: AppColors.grey500),
              ),
            ],
            if (summary.earned > 0)
              TextButton(
                onPressed: () => context.push('/wallet'),
                child: const Text('Ver mi saldo'),
              ),
          ],
        ),
      ),
    );
  }
}
