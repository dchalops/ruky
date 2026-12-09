import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../core/config/env.dart';
import '../shared/services/push_registration.dart';
import '../features/auth_driver/domain/entities/face_challenge.dart';
import '../features/auth_driver/presentation/pages/face_verify_page.dart';
import '../features/auth_driver/presentation/pages/pending_kyc_page.dart';
import '../features/auth_driver/presentation/pages/phone_login_page.dart';
import '../features/auth_driver/presentation/pages/splash_page.dart';
import '../features/documents/presentation/pages/document_upload_page.dart';
import '../features/earnings/presentation/pages/earnings_page.dart';
import '../features/home_driver/presentation/pages/home_driver_page.dart';
import '../features/home_driver/presentation/pages/schedule_list_page.dart';
import '../features/private_ride_driver/domain/entities/dispatch_offer.dart';
import '../features/private_ride_driver/presentation/pages/private_ride_request_page.dart';
import '../features/private_ride_driver/presentation/pages/private_ride_trip_page.dart';
import '../features/private_ride_driver/presentation/pages/private_rides_page.dart';
import '../features/profile_driver/presentation/pages/profile_driver_page.dart';
import '../features/route_offers/presentation/route_offers_page.dart';
import '../features/route_offers/presentation/schedule_change.dart';
import '../features/trip_execution/presentation/pages/trip_execution_page.dart';
import '../features/auth_driver/presentation/providers/auth_driver_provider.dart';
import '../shared/widgets/access_blocked_card.dart';
import 'di/providers.dart';
import '../features/chat/chat_page.dart';
import '../features/support_driver/support_driver.dart';
import '../features/profile_driver/presentation/pages/emergency_contacts_page.dart';
import '../features/profile_driver/presentation/pages/register_vehicle_page.dart';

final rootNavigatorKey = GlobalKey<NavigatorState>();
final _shellNavigatorKey = GlobalKey<NavigatorState>();

final routerProvider = Provider<GoRouter>((ref) {
  final tokenStorage = ref.watch(tokenStorageProvider);

  return GoRouter(
    navigatorKey: rootNavigatorKey,
    initialLocation: '/',
    errorBuilder: (context, state) => Scaffold(
      appBar: AppBar(title: const Text('Error')),
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.error_outline, size: 64, color: Colors.red),
            const SizedBox(height: 16),
            Text('Pagina no encontrada: ${state.matchedLocation}'),
            const SizedBox(height: 16),
            ElevatedButton(
              onPressed: () => context.go('/home'),
              child: const Text('Ir al inicio'),
            ),
          ],
        ),
      ),
    ),
    redirect: (context, state) async {
      final isSplash = state.matchedLocation == '/';
      if (isSplash) return null;

      final isAuthRoute = state.matchedLocation.startsWith('/login') ||
          state.matchedLocation.startsWith('/face') ||
          state.matchedLocation.startsWith('/pending-kyc');

      final hasToken = await tokenStorage.hasTokens();

      if (!hasToken && !isAuthRoute) return '/login';
      if (hasToken && state.matchedLocation == '/login') return '/home';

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
        path: '/pending-kyc',
        builder: (context, state) => const PendingKycPage(),
      ),

      // Main shell with bottom navigation
      ShellRoute(
        navigatorKey: _shellNavigatorKey,
        builder: (context, state, child) =>
            _DriverShell(state: state, child: child),
        routes: [
          GoRoute(
            path: '/home',
            pageBuilder: (context, state) => const NoTransitionPage(
              child: HomeDriverPage(),
            ),
          ),
          GoRoute(
            path: '/route-offers',
            pageBuilder: (context, state) => const NoTransitionPage(
              child: RouteOffersPage(),
            ),
          ),
          GoRoute(
            path: '/schedule',
            pageBuilder: (context, state) => const NoTransitionPage(
              child: ScheduleListPage(),
            ),
          ),
          GoRoute(
            path: '/earnings',
            pageBuilder: (context, state) => const NoTransitionPage(
              child: EarningsPage(),
            ),
          ),
          GoRoute(
            path: '/profile',
            pageBuilder: (context, state) => const NoTransitionPage(
              child: ProfileDriverPage(),
            ),
          ),
        ],
      ),

      // Full-screen routes
      GoRoute(
        path: '/trip/:id',
        builder: (context, state) {
          final tripId = state.pathParameters['id']!;
          return TripExecutionPage(tripId: tripId);
        },
      ),
      GoRoute(
        path: '/documents',
        builder: (context, state) => const DocumentUploadPage(),
      ),

      // Private rides: under way, scheduled to take, taken
      GoRoute(
        path: '/chat/:kind/:id',
        builder: (context, state) => ChatPage(
          kind: state.pathParameters['kind']!,
          tripId: state.pathParameters['id']!,
        ),
      ),
      GoRoute(
        path: '/support',
        builder: (context, state) => const SupportTicketsPage(),
      ),
      GoRoute(
        path: '/schedule-changes',
        builder: (context, state) => const ScheduleChangesPage(),
      ),
      GoRoute(
        path: '/emergency-contacts',
        builder: (context, state) => const EmergencyContactsPage(),
      ),
      GoRoute(
        path: '/vehicle/register',
        builder: (context, state) => const RegisterVehiclePage(),
      ),
      GoRoute(
        path: '/support/:id',
        builder: (context, state) =>
            SupportChatPage(ticketId: state.pathParameters['id']!),
      ),
      GoRoute(
        path: '/private-rides',
        builder: (context, state) => const PrivateRidesPage(),
      ),

      // Private ride: offer screen (receives DispatchOffer via extra)
      GoRoute(
        path: '/private-ride/:offerId',
        builder: (context, state) {
          final offerId = state.pathParameters['offerId']!;
          final offer = state.extra as DispatchOffer;
          return PrivateRideRequestPage(offerId: offerId, offer: offer);
        },
      ),

      // Private ride: trip execution screen
      GoRoute(
        path: '/private-ride/trip/:requestId',
        builder: (context, state) {
          final requestId = state.pathParameters['requestId']!;
          return PrivateRideTripPage(requestId: requestId);
        },
      ),
    ],
  );
});

class _DriverShell extends ConsumerWidget {
  const _DriverShell({required this.state, required this.child});

  final GoRouterState state;
  final Widget child;

  int _currentIndex() {
    final location = state.matchedLocation;
    if (location.startsWith('/route-offers')) return 1;
    if (location.startsWith('/schedule')) return 2;
    if (location.startsWith('/earnings')) return 3;
    if (location.startsWith('/profile')) return 4;
    return 0;
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Signed in: register this phone for push (once per session).
    ref.watch(pushSyncProvider);
    // Disabled app (subscription unpaid / administrative block): every tab
    // but Perfil is locked.
    final driver = ref.watch(currentDriverProvider).valueOrNull;
    final locked = driver != null &&
        !driver.accessEnabled &&
        !state.matchedLocation.startsWith('/profile');
    return Scaffold(
      body: locked
          ? AccessBlockedScreen(
              driver: driver,
              onRefresh: () => ref.invalidate(currentDriverProvider),
              onProfile: () => context.go('/profile'),
            )
          : child,
      bottomNavigationBar: NavigationBar(
        selectedIndex: _currentIndex(),
        onDestinationSelected: (i) {
          switch (i) {
            case 0:
              context.go('/home');
            case 1:
              context.go('/route-offers');
            case 2:
              context.go('/schedule');
            case 3:
              context.go('/earnings');
            case 4:
              context.go('/profile');
          }
        },
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.home_outlined),
            selectedIcon: Icon(Icons.home),
            label: 'Inicio',
          ),
          NavigationDestination(
            icon: Icon(Icons.add_road_outlined),
            selectedIcon: Icon(Icons.add_road),
            label: 'Rutas',
          ),
          NavigationDestination(
            icon: Icon(Icons.schedule_outlined),
            selectedIcon: Icon(Icons.schedule),
            label: 'Mis viajes',
          ),
          NavigationDestination(
            icon: Icon(Icons.attach_money_outlined),
            selectedIcon: Icon(Icons.attach_money),
            label: 'Ganancias',
          ),
          NavigationDestination(
            icon: Icon(Icons.person_outlined),
            selectedIcon: Icon(Icons.person),
            label: 'Perfil',
          ),
        ],
      ),
    );
  }
}
