import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/widgets/empty_state.dart';
import '../providers/route_provider.dart';

class RouteSearchPage extends ConsumerStatefulWidget {
  const RouteSearchPage({super.key});

  @override
  ConsumerState<RouteSearchPage> createState() => _RouteSearchPageState();
}

class _RouteSearchPageState extends ConsumerState<RouteSearchPage> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context)!;
    final resultsAsync = ref.watch(routeSearchResultsProvider);

    return Scaffold(
      appBar: AppBar(
        title: TextField(
          controller: _controller,
          autofocus: true,
          decoration: InputDecoration(
            hintText: l10n.searchRoutes,
            border: InputBorder.none,
            enabledBorder: InputBorder.none,
            focusedBorder: InputBorder.none,
            filled: false,
          ),
          onChanged: (v) =>
              ref.read(routeSearchQueryProvider.notifier).state = v,
        ),
        actions: [
          if (_controller.text.isNotEmpty)
            IconButton(
              icon: const Icon(Icons.clear),
              onPressed: () {
                _controller.clear();
                ref.read(routeSearchQueryProvider.notifier).state = '';
              },
            ),
        ],
      ),
      body: resultsAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => const SizedBox.shrink(),
        data: (routes) {
          if (ref.watch(routeSearchQueryProvider).length < 2) {
            return const EmptyState(
              message: 'Escribe al menos 2 caracteres',
              icon: Icons.search,
            );
          }

          if (routes.isEmpty) {
            return EmptyState(
              message: l10n.noRoutesFound,
              icon: Icons.route,
            );
          }

          return ListView.builder(
            padding: const EdgeInsets.all(16),
            itemCount: routes.length,
            itemBuilder: (context, index) {
              final route = routes[index];
              return Card(
                margin: const EdgeInsets.only(bottom: 8),
                child: ListTile(
                  leading: Container(
                    width: 40,
                    height: 40,
                    decoration: BoxDecoration(
                      color: AppColors.primary.withValues(alpha: 0.1),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Center(
                      child: Text(
                        route.badge,
                        style: AppTextStyles.labelLarge
                            .copyWith(color: AppColors.primary),
                      ),
                    ),
                  ),
                  title: Text(route.name),
                  subtitle: Text(
                    [
                      if (route.endpointsLabel.isNotEmpty) route.endpointsLabel,
                      route.priceLabel,
                    ].join(' · '),
                    style: AppTextStyles.bodySmall
                        .copyWith(color: AppColors.primary),
                  ),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => context.push('/routes/${route.id}'),
                ),
              );
            },
          );
        },
      ),
    );
  }
}
