import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../shared/widgets/app_button.dart';
import '../providers/rating_provider.dart';

class RatingPage extends ConsumerStatefulWidget {
  const RatingPage({required this.bookingId, super.key});

  final String bookingId;

  @override
  ConsumerState<RatingPage> createState() => _RatingPageState();
}

class _RatingPageState extends ConsumerState<RatingPage>
    with SingleTickerProviderStateMixin {
  int _score = 0;
  final _commentController = TextEditingController();
  double? _tipAmount;
  final _customTipController = TextEditingController();
  late final AnimationController _animController;

  @override
  void initState() {
    super.initState();
    _animController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 300),
    );
  }

  @override
  void dispose() {
    _commentController.dispose();
    _customTipController.dispose();
    _animController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_score == 0) return;

    await ref.read(submitRatingProvider.notifier).submit(
          bookingId: widget.bookingId,
          score: _score,
          comment: _commentController.text.trim().isEmpty
              ? null
              : _commentController.text.trim(),
          tipAmount: _tipAmount,
        );
  }

  void _setTip(double? amount) {
    setState(() {
      _tipAmount = amount;
      _customTipController.clear();
    });
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(submitRatingProvider);

    ref.listen<RatingState>(submitRatingProvider, (_, next) {
      if (next is RatingSuccess) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Calificación enviada')),
        );
        context.pop();
      } else if (next is RatingError) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(next.message)),
        );
      }
    });

    return Scaffold(
      appBar: AppBar(title: const Text('Calificar viaje')),
      body: ListView(
        padding: const EdgeInsets.all(24),
        children: [
          Text(
            'Como fue tu viaje?',
            style: AppTextStyles.headlineMedium,
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 32),

          // Interactive stars
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: List.generate(5, (i) {
              final starIndex = i + 1;
              return GestureDetector(
                onTap: () {
                  setState(() => _score = starIndex);
                  _animController.forward(from: 0);
                },
                child: AnimatedScale(
                  scale: _score >= starIndex ? 1.2 : 1.0,
                  duration: const Duration(milliseconds: 200),
                  child: Icon(
                    _score >= starIndex ? Icons.star : Icons.star_border,
                    size: 48,
                    color: _score >= starIndex
                        ? AppColors.warning
                        : AppColors.grey300,
                  ),
                ),
              );
            }),
          ),
          const SizedBox(height: 8),
          Text(
            _scoreLabel(),
            style: AppTextStyles.bodyMedium.copyWith(color: AppColors.grey500),
            textAlign: TextAlign.center,
          ),

          const SizedBox(height: 32),

          // Comment
          Text('Comentario (opcional)', style: AppTextStyles.titleMedium),
          const SizedBox(height: 8),
          TextField(
            controller: _commentController,
            maxLength: 500,
            maxLines: 4,
            decoration: const InputDecoration(
              hintText: 'Cuéntanos tu experiencia...',
              counterText: '',
            ),
            onChanged: (_) => setState(() {}),
          ),
          Align(
            alignment: Alignment.centerRight,
            child: Text(
              '${_commentController.text.length}/500',
              style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey500),
            ),
          ),

          const SizedBox(height: 24),

          // Tip
          Text('Propina para el conductor', style: AppTextStyles.titleMedium),
          const SizedBox(height: 4),
          Text(
            'Es 100% para tu conductor: entrégasela en efectivo o por transferencia. '
            'Le avisaremos que se la dejaste.',
            style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey500),
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              _TipOption(
                label: '\$1',
                isSelected: _tipAmount == 1,
                onTap: () => _setTip(1),
              ),
              const SizedBox(width: 8),
              _TipOption(
                label: '\$2',
                isSelected: _tipAmount == 2,
                onTap: () => _setTip(2),
              ),
              const SizedBox(width: 8),
              _TipOption(
                label: '\$5',
                isSelected: _tipAmount == 5,
                onTap: () => _setTip(5),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: SizedBox(
                  height: 48,
                  child: TextField(
                    controller: _customTipController,
                    keyboardType:
                        const TextInputType.numberWithOptions(decimal: true),
                    inputFormatters: [
                      FilteringTextInputFormatter.allow(
                          RegExp(r'^\d+\.?\d{0,2}')),
                    ],
                    decoration: const InputDecoration(
                      hintText: 'Otro',
                      prefixText: '\$ ',
                      contentPadding:
                          EdgeInsets.symmetric(horizontal: 12, vertical: 12),
                    ),
                    onChanged: (v) {
                      final amount = double.tryParse(v);
                      setState(() => _tipAmount = amount);
                    },
                  ),
                ),
              ),
            ],
          ),

          if (_tipAmount != null && _tipAmount! > 0) ...[
            const SizedBox(height: 8),
            TextButton(
              onPressed: () => _setTip(null),
              child: const Text('Sin propina'),
            ),
          ],

          const SizedBox(height: 32),

          AppButton(
            label: 'Enviar calificación',
            isLoading: state is RatingLoading,
            onPressed: _score > 0 ? _submit : null,
          ),
        ],
      ),
    );
  }

  String _scoreLabel() {
    switch (_score) {
      case 1:
        return 'Muy malo';
      case 2:
        return 'Malo';
      case 3:
        return 'Regular';
      case 4:
        return 'Bueno';
      case 5:
        return 'Excelente';
      default:
        return 'Toca una estrella';
    }
  }
}

class _TipOption extends StatelessWidget {
  const _TipOption({
    required this.label,
    required this.isSelected,
    required this.onTap,
  });

  final String label;
  final bool isSelected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
        width: 56,
        height: 48,
        decoration: BoxDecoration(
          color: isSelected
              ? AppColors.primary.withValues(alpha: 0.1)
              : AppColors.white,
          border: Border.all(
            color: isSelected ? AppColors.primary : AppColors.grey300,
            width: isSelected ? 2 : 1,
          ),
          borderRadius: BorderRadius.circular(12),
        ),
        child: Center(
          child: Text(
            label,
            style: AppTextStyles.labelLarge.copyWith(
              color: isSelected ? AppColors.primary : AppColors.grey700,
            ),
          ),
        ),
      ),
    );
  }
}
