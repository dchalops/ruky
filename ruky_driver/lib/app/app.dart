import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../shared/widgets/no_connection_wrapper.dart';
import '../shared/widgets/push_foreground_listener.dart';
import 'router.dart';
import 'theme/app_theme.dart';
import '../features/private_ride_driver/presentation/widgets/incoming_offer_listener.dart';

class RukyDriverApp extends ConsumerWidget {
  const RukyDriverApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final router = ref.watch(routerProvider);

    return MaterialApp.router(
      title: 'Ruky Conductor',
      theme: AppTheme.light,
      darkTheme: AppTheme.dark,
      themeMode: ThemeMode.light,
      routerConfig: router,
      debugShowCheckedModeBanner: false,
      builder: (context, child) {
        // On-demand ride offers pop up on any screen (polling, no push needed).
        return PushForegroundListener(
          child: IncomingOfferListener(
            child: NoConnectionWrapper(child: child ?? const SizedBox.shrink()),
          ),
        );
      },
    );
  }
}
