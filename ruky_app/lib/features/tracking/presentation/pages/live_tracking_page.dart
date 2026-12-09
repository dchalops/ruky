import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../l10n/gen/app_localizations.dart';
import '../../../../shared/widgets/map_widget.dart';
import '../providers/sos_provider.dart';
import '../providers/tracking_provider.dart';
import '../../../trip_share/trip_share.dart';
import '../../../chat/chat_page.dart';

class LiveTrackingPage extends ConsumerWidget {
  const LiveTrackingPage({required this.bookingId, super.key});

  final String bookingId;

  void _leave(BuildContext context) {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go('/trips/$bookingId');
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l10n = AppLocalizations.of(context)!;
    final tracking = ref.watch(trackingProvider(bookingId));

    // Opened with context.go (booking confirmation, push): there may be no
    // screen behind it, so back goes to the trip detail instead.
    return PopScope(
      canPop: GoRouter.of(context).canPop(),
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _leave(context);
      },
      child: Scaffold(
        body: Stack(
          children: [
            // Map
            MapWidget.map(
              initialLat: tracking.driverLat ?? -0.1807,
              initialLng: tracking.driverLng ?? -78.4678,
              initialZoom: 15,
              followCenter: true,
              showMyLocation: true,
              markers: [
                if (tracking.driverLat != null && tracking.driverLng != null)
                  MapMarker(
                    lat: tracking.driverLat!,
                    lng: tracking.driverLng!,
                    kind: MapMarkerKind.vehicle,
                  ),
              ],
            ),

            // Back button
            Positioned(
              top: MediaQuery.of(context).padding.top + 8,
              left: 8,
              child: CircleAvatar(
                backgroundColor: AppColors.white,
                child: IconButton(
                  icon: const Icon(Icons.arrow_back),
                  onPressed: () => _leave(context),
                ),
              ),
            ),

            // Chat with the driver of this route trip.
            Positioned(
              top: MediaQuery.of(context).padding.top + 8,
              right: 112,
              child: ChatButton(
                onPressed: () => context.push('/chat/booking/$bookingId'),
              ),
            ),

            // "Compartir viaje": live link for family / friends.
            Positioned(
              top: MediaQuery.of(context).padding.top + 8,
              right: 60,
              child: ShareTripButton(
                onPressed: () => shareBookingTrip(context, ref, bookingId),
              ),
            ),

            // SOS button
            Positioned(
              top: MediaQuery.of(context).padding.top + 8,
              right: 8,
              child: CircleAvatar(
                backgroundColor: AppColors.error,
                child: IconButton(
                  icon: const Icon(Icons.sos, color: AppColors.white),
                  onPressed: () => _showSosDialog(context, ref, l10n),
                ),
              ),
            ),

            // Bottom card
            Positioned(
              bottom: 0,
              left: 0,
              right: 0,
              child: SafeArea(
                child: Container(
                  margin: const EdgeInsets.all(16),
                  padding: const EdgeInsets.all(20),
                  decoration: BoxDecoration(
                    color: AppColors.white,
                    borderRadius: BorderRadius.circular(16),
                    boxShadow: [
                      BoxShadow(
                        color: AppColors.black.withValues(alpha: 0.1),
                        blurRadius: 12,
                        offset: const Offset(0, -4),
                      ),
                    ],
                  ),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      // Status
                      Row(
                        children: [
                          _statusIcon(tracking.tripStatus),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Text(
                              _statusText(tracking.tripStatus, l10n),
                              style: AppTextStyles.titleMedium,
                            ),
                          ),
                        ],
                      ),

                      // ETA
                      if (tracking.estimatedArrival != null) ...[
                        const SizedBox(height: 8),
                        Text(
                          l10n.estimatedArrival(tracking.estimatedArrival!),
                          style: AppTextStyles.bodyMedium
                              .copyWith(color: AppColors.grey700),
                        ),
                      ],

                      // Completed action
                      if (tracking.tripStatus == TripStatus.tripCompleted) ...[
                        const SizedBox(height: 16),
                        ElevatedButton(
                          onPressed: () => context.go('/home'),
                          child: Text(l10n.goHome),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _statusIcon(TripStatus status) {
    switch (status) {
      case TripStatus.driverOnTheWay:
        return const Icon(Icons.directions_car, color: AppColors.info);
      case TripStatus.driverArrived:
        return const Icon(Icons.place, color: AppColors.warning);
      case TripStatus.tripStarted:
        return const Icon(Icons.play_circle, color: AppColors.success);
      case TripStatus.tripCompleted:
        return const Icon(Icons.check_circle, color: AppColors.success);
    }
  }

  String _statusText(TripStatus status, AppLocalizations l10n) {
    switch (status) {
      case TripStatus.driverOnTheWay:
        return l10n.driverOnTheWay;
      case TripStatus.driverArrived:
        return l10n.driverArrived;
      case TripStatus.tripStarted:
        return l10n.tripStarted;
      case TripStatus.tripCompleted:
        return l10n.tripCompleted;
    }
  }

  void _showSosDialog(
    BuildContext context,
    WidgetRef ref,
    AppLocalizations l10n,
  ) {
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(l10n.sos),
        content: Text(l10n.sosConfirmation),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text(l10n.cancel),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: AppColors.error),
            onPressed: () async {
              Navigator.pop(ctx);
              final messenger = ScaffoldMessenger.of(context);
              final sent = await ref.read(triggerSosProvider)(bookingId);
              messenger.showSnackBar(
                SnackBar(
                  content: Text(sent ? l10n.sosSent : l10n.sosFailed),
                  backgroundColor: sent ? null : AppColors.error,
                  duration: const Duration(seconds: 10),
                  action: SnackBarAction(
                    label: l10n.callEmergency,
                    textColor: AppColors.white,
                    onPressed: _callEmergency,
                  ),
                ),
              );
            },
            child: Text(l10n.confirm),
          ),
        ],
      ),
    );
  }

  Future<void> _callEmergency() async {
    final uri = Uri(scheme: 'tel', path: emergencyPhoneNumber);
    if (await canLaunchUrl(uri)) {
      await launchUrl(uri);
    }
  }
}
