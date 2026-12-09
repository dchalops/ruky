import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/config/env.dart';
import '../shared/services/push_notification_service.dart';
import '../shared/services/push_registration.dart';
import '../features/notifications/presentation/providers/notification_provider.dart';
import '../features/auth/presentation/pages/complete_profile_page.dart';
import '../features/auth/presentation/pages/onboarding_page.dart';
import '../features/auth/domain/entities/face_challenge.dart';
import '../features/auth/presentation/pages/face_verify_page.dart';
import '../features/auth/presentation/pages/permissions_page.dart';
import '../features/auth/presentation/pages/phone_login_page.dart';
import '../features/auth/presentation/pages/splash_page.dart';
import '../features/booking/presentation/pages/booking_confirmation_page.dart';
import '../features/booking/presentation/pages/booking_step1_page.dart';
import '../features/booking/presentation/pages/booking_step2_page.dart';
import '../features/booking/presentation/pages/booking_step3_page.dart';
import '../features/booking/presentation/pages/booking_step4_page.dart';
import '../features/notifications/presentation/pages/notification_preferences_page.dart';
import '../features/notifications/presentation/pages/notifications_list_page.dart';
import '../features/payments/presentation/pages/payment_methods_page.dart';
import '../features/profile/presentation/pages/edit_profile_page.dart';
import '../features/profile/presentation/pages/emergency_contacts_page.dart';
import '../features/profile/presentation/pages/favorite_locations_page.dart';
import '../features/profile/presentation/pages/profile_page.dart';
import '../features/rating/presentation/pages/rating_page.dart';
import '../features/routes/presentation/pages/home_page.dart';
import '../features/routes/presentation/pages/route_detail_page.dart';
import '../features/routes/presentation/pages/route_search_page.dart';
import '../features/support/presentation/pages/support_page.dart';
import '../features/private_ride/presentation/pages/destination_search_page.dart';
import '../features/private_ride/presentation/pages/map_picker_page.dart';
import '../features/private_ride/presentation/pages/private_ride_page.dart';
import '../features/private_ride/presentation/pages/private_ride_tracking_page.dart';
import '../features/tracking/presentation/pages/live_tracking_page.dart';
import '../features/trip_history/presentation/pages/trip_detail_page.dart';
import '../features/trip_history/presentation/pages/trip_history_page.dart';
import '../shared/widgets/generic_error_page.dart';
import 'di/providers.dart';
import '../features/referrals/referrals.dart';
import '../features/wallet/wallet.dart';
import '../features/chat/chat_page.dart';

final _rootNavigatorKey = GlobalKey<NavigatorState>();
final _shellNavigatorKey = GlobalKey<NavigatorState>();

final routerProvider = Provider<GoRouter>((ref) {
  final tokenStorage = ref.watch(tokenStorageProvider);

  return GoRouter(
    navigatorKey: _rootNavigatorKey,
    initialLocation: '/',
    errorBuilder: (context, state) => GenericErrorPage(
      errorCode: '404',
      message: 'Pagina no encontrada: ${state.matchedLocation}',
    ),
    redirect: (context, state) async {
      final isSplash = state.matchedLocation == '/';
      if (isSplash) return null;

      final isAuthRoute = state.matchedLocation.startsWith('/login') ||
          state.matchedLocation.startsWith('/face') ||
          state.matchedLocation.startsWith('/onboarding') ||
          state.matchedLocation.startsWith('/permissions');
      // Reached right after face verification, so it needs a session; it must
      // not be bounced to /home like the pre-login screens.
      final isCompleteProfile =
          state.matchedLocation.startsWith('/complete-profile');

      final hasToken = await tokenStorage.hasTokens();

      if (!hasToken && !isAuthRoute) return '/login';
      if (hasToken && isAuthRoute) return '/home';
      if (isCompleteProfile) return null;

      // Feature flag: block private-ride if not enabled
      if (state.matchedLocation.startsWith('/private-ride') &&
          !Env.privateRideEnabled) {
        return '/home';
      }

      return null;
    },
    routes: [
      GoRoute(
        path: '/',
        builder: (context, state) => const SplashPage(),
      ),
      GoRoute(
        path: '/onboarding',
        builder: (context, state) => const OnboardingPage(),
      ),
      GoRoute(
        path: '/permissions',
        builder: (context, state) => const PermissionsPage(),
      ),
      GoRoute(
        path: '/login',
        builder: (context, state) => const PhoneLoginPage(),
      ),
      GoRoute(
        path: '/face',
        builder: (context, state) {
          final challenge = state.extra;
          // Opened without a challenge (e.g. restored route): start over.
          if (challenge is! FaceChallenge) return const PhoneLoginPage();
          return FaceVerifyPage(challenge: challenge);
        },
      ),
      GoRoute(
        path: '/complete-profile',
        builder: (context, state) => const CompleteProfilePage(),
      ),

      // Main shell with bottom navigation
      ShellRoute(
        navigatorKey: _shellNavigatorKey,
        builder: (context, state, child) =>
            _MainShell(state: state, child: child),
        routes: [
          GoRoute(
            path: '/home',
            pageBuilder: (context, state) => const NoTransitionPage(
              child: HomePage(),
            ),
          ),
          GoRoute(
            path: '/trips',
            pageBuilder: (context, state) => const NoTransitionPage(
              child: TripHistoryPage(),
            ),
          ),
          // Booking detail with the bottom menu (Inicio, Viajes, …): reached
          // from tracking, history and the confirmation, never a dead end.
          GoRoute(
            path: '/trips/:id',
            builder: (context, state) =>
                TripDetailPage(bookingId: state.pathParameters['id']!),
          ),
          GoRoute(
            path: '/notifications',
            pageBuilder: (context, state) => const NoTransitionPage(
              child: NotificationsListPage(),
            ),
          ),
          GoRoute(
            path: '/profile',
            pageBuilder: (context, state) => const NoTransitionPage(
              child: ProfilePage(),
            ),
          ),
        ],
      ),

      // Full-screen routes
      GoRoute(
        path: '/routes/:id',
        builder: (context, state) {
          final routeId = state.pathParameters['id']!;
          return RouteDetailPage(routeId: routeId);
        },
      ),
      GoRoute(
        path: '/search',
        builder: (context, state) => const RouteSearchPage(),
      ),

      // Booking flow
      GoRoute(
        path: '/booking/step1',
        builder: (context, state) {
          final args = state.extra! as Map<String, dynamic>;
          return BookingStep1Page(routeId: args['routeId'] as String);
        },
      ),
      GoRoute(
        path: '/booking/step2',
        builder: (context, state) {
          final args = state.extra! as Map<String, dynamic>;
          return BookingStep2Page(args: args);
        },
      ),
      GoRoute(
        path: '/booking/step3',
        builder: (context, state) {
          final args = state.extra! as Map<String, dynamic>;
          return BookingStep3Page(args: args);
        },
      ),
      GoRoute(
        path: '/booking/step4',
        builder: (context, state) {
          final args = state.extra! as Map<String, dynamic>;
          return BookingStep4Page(args: args);
        },
      ),
      GoRoute(
        path: '/booking/confirmation',
        builder: (context, state) {
          final bookingId = state.extra as String? ?? '';
          return BookingConfirmationPage(bookingId: bookingId);
        },
      ),

      // Tracking
      GoRoute(
        path: '/tracking/:bookingId',
        builder: (context, state) {
          final bookingId = state.pathParameters['bookingId']!;
          return LiveTrackingPage(bookingId: bookingId);
        },
      ),

      // Trip detail (inside the shell: bottom menu visible) & rating
      GoRoute(
        path: '/rating',
        builder: (context, state) {
          final bookingId = state.extra as String? ?? '';
          return RatingPage(bookingId: bookingId);
        },
      ),

      // Profile sub-pages
      GoRoute(
        path: '/profile/edit',
        builder: (context, state) => const EditProfilePage(),
      ),
      GoRoute(
        path: '/profile/emergency-contacts',
        builder: (context, state) => const EmergencyContactsPage(),
      ),
      GoRoute(
        path: '/profile/favorites',
        builder: (context, state) => const FavoriteLocationsPage(),
      ),

      // Payment methods
      GoRoute(
        path: '/payment-methods',
        builder: (context, state) => const PaymentMethodsPage(),
      ),
      GoRoute(
        path: '/chat/:kind/:id',
        builder: (context, state) => ChatPage(
          kind: state.pathParameters['kind']!,
          tripId: state.pathParameters['id']!,
        ),
      ),
      GoRoute(
        path: '/wallet',
        builder: (context, state) => const WalletPage(),
      ),
      GoRoute(
        path: '/referrals',
        builder: (context, state) => const ReferralsPage(),
      ),

      // Notification preferences
      GoRoute(
        path: '/notification-preferences',
        builder: (context, state) => const NotificationPreferencesPage(),
      ),

      // Support
      GoRoute(
        path: '/support',
        builder: (context, state) => const SupportPage(),
      ),

      // Private ride flow
      GoRoute(
        path: '/private-ride',
        builder: (context, state) {
          final extra = state.extra;
          final schedule = extra is Map && extra['schedule'] == true;
          return PrivateRidePage(startScheduled: schedule);
        },
      ),
      GoRoute(
        path: '/private-ride/tracking/:requestId',
        builder: (context, state) {
          final requestId = state.pathParameters['requestId']!;
          return PrivateRideTrackingPage(requestId: requestId);
        },
      ),
      GoRoute(
        path: '/private-ride/search-destination',
        builder: (context, state) {
          final args = state.extra;
          return args is PlaceSearchArgs
              ? DestinationSearchPage(args: args)
              : const DestinationSearchPage();
        },
      ),
      GoRoute(
        path: '/private-ride/map-picker',
        builder: (context, state) {
          final args = state.extra;
          return args is MapPickerArgs
              ? MapPickerPage(
                  title: args.title,
                  initialLat: args.lat,
                  initialLng: args.lng,
                )
              : const MapPickerPage();
        },
      ),
    ],
  );
});

class _MainShell extends ConsumerWidget {
  const _MainShell({required this.state, required this.child});

  final GoRouterState state;
  final Widget child;

  int _currentIndex() {
    final location = state.matchedLocation;
    if (location.startsWith('/trips')) return 1;
    if (location.startsWith('/notifications')) return 2;
    if (location.startsWith('/profile')) return 3;
    return 0;
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Signed in: register this phone for push (once per session).
    ref
      ..watch(pushSyncProvider)
      ..watch(pushHandlersProvider);
    final unreadCount = ref.watch(unreadNotificationCountProvider);

    return Scaffold(
      body: child,
      bottomNavigationBar: NavigationBar(
        selectedIndex: _currentIndex(),
        onDestinationSelected: (i) {
          switch (i) {
            case 0:
              context.go('/home');
            case 1:
              context.go('/trips');
            case 2:
              context.go('/notifications');
            case 3:
              context.go('/profile');
          }
        },
        destinations: [
          const NavigationDestination(
            icon: Icon(Icons.home_outlined),
            selectedIcon: Icon(Icons.home),
            label: 'Inicio',
          ),
          const NavigationDestination(
            icon: Icon(Icons.history_outlined),
            selectedIcon: Icon(Icons.history),
            label: 'Viajes',
          ),
          NavigationDestination(
            icon: Badge(
              isLabelVisible: unreadCount > 0,
              label: Text('$unreadCount'),
              child: const Icon(Icons.notifications_outlined),
            ),
            selectedIcon: Badge(
              isLabelVisible: unreadCount > 0,
              label: Text('$unreadCount'),
              child: const Icon(Icons.notifications),
            ),
            label: 'Alertas',
          ),
          const NavigationDestination(
            icon: Icon(Icons.person_outlined),
            selectedIcon: Icon(Icons.person),
            label: 'Perfil',
          ),
        ],
      ),
    );
  }
}
