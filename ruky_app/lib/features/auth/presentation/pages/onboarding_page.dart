import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../core/constants/app_constants.dart';
import '../../../../core/storage/hive_boxes.dart';
import '../../../../l10n/gen/app_localizations.dart';

class OnboardingPage extends StatefulWidget {
  const OnboardingPage({super.key});

  @override
  State<OnboardingPage> createState() => _OnboardingPageState();
}

class _OnboardingPageState extends State<OnboardingPage> {
  final _controller = PageController();
  int _currentPage = 0;

  static const _pageColors = [
    AppColors.primary,
    AppColors.secondary,
    AppColors.violet,
  ];

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _next() {
    if (_currentPage < 2) {
      _controller.nextPage(
        duration: const Duration(milliseconds: 300),
        curve: Curves.easeInOut,
      );
    } else {
      _finish();
    }
  }

  void _finish() {
    HiveBoxes.preferences.put(AppConstants.onboardingSeenKey, 'true');
    context.go('/permissions');
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;

    final pages = [
      _OnboardingContent(
        icon: Icons.shield_outlined,
        title: l10n.onboardingTitle1,
        description: l10n.onboardingDesc1,
        color: _pageColors[0],
      ),
      _OnboardingContent(
        icon: Icons.touch_app_outlined,
        title: l10n.onboardingTitle2,
        description: l10n.onboardingDesc2,
        color: _pageColors[1],
      ),
      _OnboardingContent(
        icon: Icons.gps_fixed,
        title: l10n.onboardingTitle3,
        description: l10n.onboardingDesc3,
        color: _pageColors[2],
      ),
    ];
    final pageColor = _pageColors[_currentPage];

    return Scaffold(
      body: AnimatedContainer(
        duration: const Duration(milliseconds: 400),
        decoration: BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [pageColor.withValues(alpha: 0.14), AppColors.white],
          ),
        ),
        child: SafeArea(
          child: Column(
            children: [
              Align(
                alignment: Alignment.topRight,
                child: TextButton(
                  onPressed: _finish,
                  child: Text(l10n.skip),
                ),
              ),
              Expanded(
                child: PageView(
                  controller: _controller,
                  onPageChanged: (i) => setState(() => _currentPage = i),
                  children: pages,
                ),
              ),
              Padding(
                padding: const EdgeInsets.all(24),
                child: Row(
                  children: [
                    // Dots
                    Row(
                      children: List.generate(3, (i) {
                        return AnimatedContainer(
                          duration: const Duration(milliseconds: 300),
                          width: _currentPage == i ? 28 : 8,
                          height: 8,
                          margin: const EdgeInsets.only(right: 6),
                          decoration: BoxDecoration(
                            color: _currentPage == i
                                ? pageColor
                                : AppColors.grey300,
                            borderRadius: BorderRadius.circular(4),
                          ),
                        );
                      }),
                    ),
                    const Spacer(),
                    FloatingActionButton(
                      onPressed: _next,
                      backgroundColor: pageColor,
                      foregroundColor: AppColors.white,
                      child: Icon(
                        _currentPage == 2 ? Icons.check : Icons.arrow_forward,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _OnboardingContent extends StatelessWidget {
  const _OnboardingContent({
    required this.icon,
    required this.title,
    required this.description,
    required this.color,
  });

  final IconData icon;
  final String title;
  final String description;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 32),
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Container(
            width: 200,
            height: 200,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: color.withValues(alpha: 0.12),
            ),
            child: Center(
              child: Container(
                width: 136,
                height: 136,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  gradient: LinearGradient(
                    begin: Alignment.topLeft,
                    end: Alignment.bottomRight,
                    colors: [color, Color.lerp(color, AppColors.black, 0.25)!],
                  ),
                  boxShadow: AppColors.softShadow(color),
                ),
                child: Icon(icon, size: 68, color: AppColors.white),
              ),
            ),
          ),
          const SizedBox(height: 40),
          Text(
            title,
            style: AppTextStyles.headlineLarge.copyWith(
              color: AppColors.grey900,
            ),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 16),
          Text(
            description,
            style: AppTextStyles.bodyLarge.copyWith(color: AppColors.grey700),
            textAlign: TextAlign.center,
          ),
        ],
      ),
    );
  }
}
