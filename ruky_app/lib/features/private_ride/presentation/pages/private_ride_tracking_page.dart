import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../core/constants/app_constants.dart';
import '../../../../shared/widgets/app_button.dart';
import '../../../../shared/widgets/map_widget.dart';
import '../../domain/entities/dispatch_request.dart';
import '../providers/dispatch_provider.dart';
import '../widgets/driver_info_card.dart';
import 'destination_search_page.dart';
import '../../../trip_share/trip_share.dart';
import '../../../chat/chat_page.dart';

class PrivateRideTrackingPage extends ConsumerStatefulWidget {
  const PrivateRideTrackingPage({required this.requestId, super.key});

  final String requestId;

  @override
  ConsumerState<PrivateRideTrackingPage> createState() =>
      _PrivateRideTrackingPageState();
}

class _PrivateRideTrackingPageState
    extends ConsumerState<PrivateRideTrackingPage> {
  String get requestId => widget.requestId;

  @override
  void initState() {
    super.initState();
    // Opened from "Viajes", Inicio or a push: load the ride and follow it.
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final notifier = ref.read(dispatchStateProvider.notifier);
      if (notifier.activeRequestId != requestId ||
          ref.read(dispatchStateProvider) is DispatchIdle) {
        notifier.resume(requestId);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final ref = this.ref;
    final dispatchState = ref.watch(dispatchStateProvider);

    return Scaffold(
      body: Stack(
        children: [
          // Map
          _buildMap(dispatchState),

          // Back / SOS buttons
          Positioned(
            top: MediaQuery.of(context).padding.top + 8,
            left: 8,
            right: 8,
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                CircleAvatar(
                  backgroundColor: AppColors.white,
                  child: IconButton(
                    icon: const Icon(Icons.arrow_back),
                    onPressed: () =>
                        context.canPop() ? context.pop() : context.go('/home'),
                  ),
                ),
                if (dispatchState is DispatchOnTrip ||
                    dispatchState is DispatchAssigned ||
                    dispatchState is DispatchDriverArrived)
                  Row(
                    children: [
                      // Chat with the driver.
                      ChatButton(
                        onPressed: () => context.push('/chat/ride/$requestId'),
                      ),
                      const SizedBox(width: 8),
                      // "Compartir viaje": live link for family / friends.
                      ShareTripButton(
                        onPressed: () => _shareRide(context, dispatchState),
                      ),
                      const SizedBox(width: 8),
                      CircleAvatar(
                        backgroundColor: AppColors.error,
                        child: IconButton(
                          icon: const Icon(Icons.sos, color: AppColors.white),
                          onPressed: () => _showSosDialog(context),
                        ),
                      ),
                    ],
                  ),
              ],
            ),
          ),

          // Bottom content
          Positioned(
            bottom: 0,
            left: 0,
            right: 0,
            child: SafeArea(
              child: _buildBottomContent(context, ref, dispatchState),
            ),
          ),
        ],
      ),
    );
  }

  void _shareRide(BuildContext context, DispatchState state) {
    final r = _extractRequest(state);
    if (r == null) return;
    shareTripLink(
      context,
      ref,
      kind: 'RIDE',
      id: r.requestId,
      title: 'Carrera privada',
      driverName: r.driver?.name,
      vehicle: r.vehicle == null
          ? null
          : '${r.vehicle!.model} ${r.vehicle!.color}'.trim(),
      plate: r.vehicle?.plate,
      origin: r.originLat != null && r.originLng != null
          ? SharePoint(
              r.originAddress ?? 'Recogida', r.originLat!, r.originLng!)
          : null,
      destination: r.destLat != null && r.destLng != null
          ? SharePoint(r.destAddress ?? 'Destino', r.destLat!, r.destLng!)
          : null,
    );
  }

  Widget _buildMap(DispatchState state) {
    double lat = AppConstants.quitoLat;
    double lng = AppConstants.quitoLng;

    // Try to center on driver location if available
    final request = _extractRequest(state);
    if (request?.driver?.lat != null && request?.driver?.lng != null) {
      lat = request!.driver!.lat!;
      lng = request.driver!.lng!;
    } else if (request?.originLat != null && request?.originLng != null) {
      lat = request!.originLat!;
      lng = request.originLng!;
    }

    return MapWidget.map(
      initialLat: lat,
      initialLng: lng,
      initialZoom: 15,
      followCenter: true,
      markers: [
        if (request?.originLat != null && request?.originLng != null)
          MapMarker(
            lat: request!.originLat!,
            lng: request.originLng!,
            kind: MapMarkerKind.origin,
          ),
        if (request?.destLat != null && request?.destLng != null)
          MapMarker(
            lat: request!.destLat!,
            lng: request.destLng!,
            kind: MapMarkerKind.destination,
          ),
        if (request?.driver?.lat != null && request?.driver?.lng != null)
          MapMarker(
            lat: request!.driver!.lat!,
            lng: request.driver!.lng!,
            kind: MapMarkerKind.vehicle,
          ),
      ],
    );
  }

  DispatchRequest? _extractRequest(DispatchState state) {
    return switch (state) {
      DispatchAssigned(request: final r) => r,
      DispatchDriverArrived(request: final r) => r,
      DispatchOnTrip(request: final r) => r,
      DispatchCompleted(request: final r) => r,
      DispatchDestinationChangePreview(request: final r) => r,
      _ => null,
    };
  }

  Widget _buildBottomContent(
    BuildContext context,
    WidgetRef ref,
    DispatchState state,
  ) {
    return switch (state) {
      DispatchIdle() => const Card(
          margin: EdgeInsets.all(16),
          child: Padding(
            padding: EdgeInsets.all(24),
            child: Center(child: CircularProgressIndicator()),
          ),
        ),
      DispatchScheduled(request: final request) => _ScheduledCard(
          request: request,
          onCancel: () => _handleCancel(context, ref),
          onGoHome: () => context.go('/home'),
        ),
      DispatchSearching() => _SearchingCard(
          requestId: requestId,
          onCancel: () => _handleCancel(context, ref),
        ),
      DispatchAssigned(request: final request) => _AssignedCard(
          request: request,
          onCancel: () => _handleCancelWithWarning(context, ref, request),
        ),
      DispatchDriverArrived(request: final request) =>
        _DriverArrivedCard(request: request),
      DispatchOnTrip(request: final request) => _OnTripCard(
          request: request,
          onChangeDestination: () =>
              _handleChangeDestination(context, ref, request),
        ),
      DispatchCompleted(request: final request) => _CompletedCard(
          request: request,
          onRate: () => context.push('/rating', extra: request.requestId),
          onGoHome: () => context.go('/home'),
        ),
      DispatchCancelled(reason: final reason) => _CancelledCard(
          reason: reason,
          onGoBack: () => context.go('/home'),
        ),
      DispatchDestinationChangePreview(
        request: final request,
        change: final change,
      ) =>
        _DestinationChangeCard(
          change: change,
          onConfirm: () => ref
              .read(dispatchStateProvider.notifier)
              .confirmDestinationChange(request.requestId),
          onCancel: () => ref
              .read(dispatchStateProvider.notifier)
              .dismissDestinationChange(),
        ),
      DispatchError(message: final message) => _ErrorCard(
          message: message,
          onGoBack: () => context.go('/home'),
        ),
      _ => const SizedBox.shrink(),
    };
  }

  void _handleCancel(BuildContext context, WidgetRef ref) {
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Cancelar viaje'),
        content: const Text('Estas seguro que deseas cancelar la busqueda?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('No'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: AppColors.error),
            onPressed: () {
              Navigator.pop(ctx);
              ref.read(dispatchStateProvider.notifier).cancel(requestId);
            },
            child: const Text('Si, cancelar'),
          ),
        ],
      ),
    );
  }

  void _handleCancelWithWarning(
    BuildContext context,
    WidgetRef ref,
    DispatchRequest request,
  ) {
    final etaMinutes = (request.pickupETASeconds ?? 0) / 60;
    final hasFee = etaMinutes < 3;

    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Cancelar viaje'),
        content: Text(
          hasFee
              ? 'El conductor ya esta cerca. Se podria cobrar una tarifa '
                  'de cancelación. ¿Deseas continuar?'
              : 'Estas seguro que deseas cancelar el viaje?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('No'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: AppColors.error),
            onPressed: () {
              Navigator.pop(ctx);
              ref.read(dispatchStateProvider.notifier).cancel(requestId);
            },
            child: const Text('Si, cancelar'),
          ),
        ],
      ),
    );
  }

  Future<void> _handleChangeDestination(
    BuildContext context,
    WidgetRef ref,
    DispatchRequest request,
  ) async {
    final result = await context.push<DestinationSearchResult>(
      '/private-ride/search-destination',
    );

    if (result == null) return;

    ref.read(dispatchStateProvider.notifier).changeDestination(
          request.requestId,
          newDestLat: result.lat,
          newDestLng: result.lng,
          newDestAddress: result.address,
        );
  }

  void _showSosDialog(BuildContext context) {
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('SOS'),
        content: const Text(
          'Se enviará tu ubicación a tus contactos de emergencia y a las '
          'autoridades. Deseas continuar?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancelar'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: AppColors.error),
            onPressed: () {
              Navigator.pop(ctx);
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(content: Text('SOS activado')),
              );
            },
            child: const Text('Confirmar SOS'),
          ),
        ],
      ),
    );
  }
}

// ── SEARCHING state card ──

class _SearchingCard extends StatefulWidget {
  const _SearchingCard({
    required this.requestId,
    required this.onCancel,
  });

  final String requestId;
  final VoidCallback onCancel;

  @override
  State<_SearchingCard> createState() => _SearchingCardState();
}

class _SearchingCardState extends State<_SearchingCard>
    with SingleTickerProviderStateMixin {
  late final AnimationController _pulseController;

  @override
  void initState() {
    super.initState();
    _pulseController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1200),
    )..repeat(reverse: true);
  }

  @override
  void dispose() {
    _pulseController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return _BottomCard(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          AnimatedBuilder(
            animation: _pulseController,
            builder: (context, child) {
              final scale = 1.0 + (_pulseController.value * 0.15);
              return Transform.scale(
                scale: scale,
                child: Container(
                  width: 64,
                  height: 64,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: AppColors.primary.withValues(
                      alpha: 0.15 + (_pulseController.value * 0.15),
                    ),
                  ),
                  child: const Icon(
                    Icons.local_taxi,
                    size: 32,
                    color: AppColors.primary,
                  ),
                ),
              );
            },
          ),
          const SizedBox(height: 16),
          Text(
            'Buscando conductor...',
            style: AppTextStyles.titleLarge,
          ),
          const SizedBox(height: 8),
          Text(
            'Tu carrera quedó registrada. Buscamos durante unos minutos '
            'ampliando la zona; si ningún conductor acepta, se cancela sola '
            'sin costo y te avisamos.',
            textAlign: TextAlign.center,
            style: AppTextStyles.bodyMedium.copyWith(
              color: AppColors.grey500,
            ),
          ),
          const SizedBox(height: 20),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton(
              onPressed: widget.onCancel,
              style: OutlinedButton.styleFrom(
                foregroundColor: AppColors.error,
                side: const BorderSide(color: AppColors.error),
              ),
              child: const Text('Cancelar búsqueda'),
            ),
          ),
        ],
      ),
    );
  }
}

// ── ASSIGNED state card ──

class _AssignedCard extends StatelessWidget {
  const _AssignedCard({
    required this.request,
    required this.onCancel,
  });

  final DispatchRequest request;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    return _BottomCard(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (request.driver != null && request.vehicle != null)
            DriverInfoCard(
              driver: request.driver!,
              vehicle: request.vehicle!,
              pickupETASeconds: request.pickupETASeconds,
            ),
          const SizedBox(height: 12),
          SizedBox(
            width: double.infinity,
            child: OutlinedButton(
              onPressed: onCancel,
              style: OutlinedButton.styleFrom(
                foregroundColor: AppColors.error,
                side: const BorderSide(color: AppColors.error),
              ),
              child: const Text('Cancelar viaje'),
            ),
          ),
        ],
      ),
    );
  }
}

// ── DRIVER_ARRIVED state card ──

class _DriverArrivedCard extends StatelessWidget {
  const _DriverArrivedCard({required this.request});

  final DispatchRequest request;

  @override
  Widget build(BuildContext context) {
    return _BottomCard(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          // Banner
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(vertical: 12),
            decoration: BoxDecoration(
              color: AppColors.success.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                const Icon(Icons.check_circle, color: AppColors.success),
                const SizedBox(width: 8),
                Text(
                  'Tu conductor ha llegado',
                  style: AppTextStyles.titleMedium.copyWith(
                    color: AppColors.success,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          if (request.driver != null && request.vehicle != null)
            DriverInfoCard(
              driver: request.driver!,
              vehicle: request.vehicle!,
              showCallButton: true,
            ),
        ],
      ),
    );
  }
}

// ── ON_TRIP state card ──

class _OnTripCard extends StatelessWidget {
  const _OnTripCard({
    required this.request,
    required this.onChangeDestination,
  });

  final DispatchRequest request;
  final VoidCallback onChangeDestination;

  String _formatDuration(int? totalSeconds) {
    if (totalSeconds == null) return '--';
    final minutes = totalSeconds ~/ 60;
    return '$minutes min';
  }

  @override
  Widget build(BuildContext context) {
    return DraggableScrollableSheet(
      initialChildSize: 0.25,
      minChildSize: 0.15,
      maxChildSize: 0.45,
      snap: true,
      snapSizes: const [0.15, 0.25, 0.45],
      builder: (context, scrollController) {
        return Container(
          decoration: const BoxDecoration(
            color: AppColors.white,
            borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
            boxShadow: [
              BoxShadow(
                color: Color(0x1A000000),
                blurRadius: 16,
                offset: Offset(0, -4),
              ),
            ],
          ),
          child: ListView(
            controller: scrollController,
            padding: const EdgeInsets.all(20),
            children: [
              // Drag handle
              Center(
                child: Container(
                  width: 40,
                  height: 4,
                  decoration: BoxDecoration(
                    color: AppColors.grey300,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              const SizedBox(height: 12),

              // Status
              Row(
                children: [
                  const Icon(
                    Icons.navigation,
                    color: AppColors.primary,
                  ),
                  const SizedBox(width: 8),
                  Text('En camino', style: AppTextStyles.titleLarge),
                ],
              ),

              const SizedBox(height: 12),

              // Trip info
              Row(
                children: [
                  _TripInfoChip(
                    icon: Icons.schedule,
                    value: _formatDuration(request.tripDurationSeconds),
                    label: 'ETA destino',
                  ),
                  const SizedBox(width: 16),
                  _TripInfoChip(
                    icon: Icons.straighten,
                    value: request.distanceKm != null
                        ? '${request.distanceKm!.toStringAsFixed(1)} km'
                        : '--',
                    label: 'Distancia',
                  ),
                ],
              ),

              const SizedBox(height: 16),

              // Driver info
              if (request.driver != null && request.vehicle != null)
                DriverInfoCard(
                  driver: request.driver!,
                  vehicle: request.vehicle!,
                  showCallButton: true,
                ),

              const SizedBox(height: 12),

              // Change destination button
              SizedBox(
                width: double.infinity,
                child: OutlinedButton.icon(
                  onPressed: onChangeDestination,
                  icon: const Icon(Icons.edit_location_alt),
                  label: const Text('Cambiar destino'),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class _TripInfoChip extends StatelessWidget {
  const _TripInfoChip({
    required this.icon,
    required this.value,
    required this.label,
  });

  final IconData icon;
  final String value;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: AppColors.grey50,
          borderRadius: BorderRadius.circular(12),
        ),
        child: Column(
          children: [
            Icon(icon, color: AppColors.primary, size: 22),
            const SizedBox(height: 4),
            Text(value, style: AppTextStyles.titleMedium),
            Text(
              label,
              style: AppTextStyles.bodySmall.copyWith(
                color: AppColors.grey500,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

// ── COMPLETED state card ──

class _CompletedCard extends StatelessWidget {
  const _CompletedCard({
    required this.request,
    required this.onRate,
    required this.onGoHome,
  });

  final DispatchRequest request;
  final VoidCallback onRate;
  final VoidCallback onGoHome;

  @override
  Widget build(BuildContext context) {
    return _BottomCard(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(
            Icons.check_circle,
            size: 56,
            color: AppColors.success,
          ),
          const SizedBox(height: 12),
          Text('Viaje completado', style: AppTextStyles.headlineMedium),
          const SizedBox(height: 16),

          // Trip summary
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: AppColors.grey50,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Column(
              children: [
                _SummaryRow(
                  label: 'Tarifa',
                  value: request.finalFare != null
                      ? '\$${request.finalFare!.toStringAsFixed(2)}'
                      : '--',
                ),
                const SizedBox(height: 8),
                _SummaryRow(
                  label: 'Duracion',
                  value: request.tripDurationSeconds != null
                      ? '${(request.tripDurationSeconds! / 60).ceil()} min'
                      : '--',
                ),
                const SizedBox(height: 8),
                _SummaryRow(
                  label: 'Distancia',
                  value: request.distanceKm != null
                      ? '${request.distanceKm!.toStringAsFixed(1)} km'
                      : '--',
                ),
              ],
            ),
          ),

          const SizedBox(height: 16),

          SizedBox(
            width: double.infinity,
            child: AppButton(
              label: 'Calificar conductor',
              onPressed: onRate,
            ),
          ),
          const SizedBox(height: 8),
          SizedBox(
            width: double.infinity,
            child: AppButton(
              label: 'Volver al inicio',
              variant: AppButtonVariant.text,
              onPressed: onGoHome,
            ),
          ),
        ],
      ),
    );
  }
}

class _SummaryRow extends StatelessWidget {
  const _SummaryRow({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(
          label,
          style: AppTextStyles.bodyMedium.copyWith(color: AppColors.grey700),
        ),
        Text(
          value,
          style: AppTextStyles.titleMedium,
        ),
      ],
    );
  }
}

// ── CANCELLED state card ──

class _CancelledCard extends StatelessWidget {
  const _CancelledCard({
    required this.reason,
    required this.onGoBack,
  });

  final String reason;
  final VoidCallback onGoBack;

  @override
  Widget build(BuildContext context) {
    return _BottomCard(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(
            Icons.cancel,
            size: 56,
            color: AppColors.error,
          ),
          const SizedBox(height: 12),
          Text('Viaje cancelado', style: AppTextStyles.headlineMedium),
          const SizedBox(height: 8),
          Text(
            reason,
            style: AppTextStyles.bodyMedium.copyWith(
              color: AppColors.grey700,
            ),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 20),
          SizedBox(
            width: double.infinity,
            child: AppButton(
              label: 'Volver',
              onPressed: onGoBack,
            ),
          ),
        ],
      ),
    );
  }
}

// ── DESTINATION CHANGE preview card ──

class _DestinationChangeCard extends StatelessWidget {
  const _DestinationChangeCard({
    required this.change,
    required this.onConfirm,
    required this.onCancel,
  });

  final DestinationChange change;
  final VoidCallback onConfirm;
  final VoidCallback onCancel;

  @override
  Widget build(BuildContext context) {
    final isIncrease = change.fareDelta > 0;

    return _BottomCard(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(
            Icons.edit_location_alt,
            size: 40,
            color: AppColors.primary,
          ),
          const SizedBox(height: 12),
          Text('Cambio de destino', style: AppTextStyles.titleLarge),
          const SizedBox(height: 16),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: AppColors.grey50,
              borderRadius: BorderRadius.circular(12),
            ),
            child: Column(
              children: [
                _SummaryRow(
                  label: 'Nueva tarifa',
                  value: '\$${change.newFare.toStringAsFixed(2)}',
                ),
                const SizedBox(height: 8),
                _SummaryRow(
                  label: 'Diferencia',
                  value: '${isIncrease ? '+' : ''}'
                      '\$${change.fareDelta.toStringAsFixed(2)}',
                ),
                const SizedBox(height: 8),
                _SummaryRow(
                  label: 'Nueva distancia',
                  value: '${change.newDistanceKm.toStringAsFixed(1)} km',
                ),
                const SizedBox(height: 8),
                _SummaryRow(
                  label: 'Nuevo tiempo',
                  value: '${(change.newDurationSeconds / 60).ceil()} min',
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: onCancel,
                  child: const Text('Cancelar'),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: AppButton(
                  label: 'Confirmar',
                  onPressed: onConfirm,
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

// ── ERROR state card ──

class _ErrorCard extends StatelessWidget {
  const _ErrorCard({
    required this.message,
    required this.onGoBack,
  });

  final String message;
  final VoidCallback onGoBack;

  @override
  Widget build(BuildContext context) {
    return _BottomCard(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(
            Icons.error_outline,
            size: 56,
            color: AppColors.error,
          ),
          const SizedBox(height: 12),
          Text('Error', style: AppTextStyles.headlineMedium),
          const SizedBox(height: 8),
          Text(
            message,
            style: AppTextStyles.bodyMedium.copyWith(
              color: AppColors.grey700,
            ),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 20),
          SizedBox(
            width: double.infinity,
            child: AppButton(
              label: 'Volver',
              onPressed: onGoBack,
            ),
          ),
        ],
      ),
    );
  }
}

// ── Shared bottom card container ──

class _BottomCard extends StatelessWidget {
  const _BottomCard({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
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
      child: child,
    );
  }
}

/// Scheduled ride: confirmed, no driver search until shortly before pickup.
class _ScheduledCard extends StatelessWidget {
  const _ScheduledCard({
    required this.request,
    required this.onCancel,
    required this.onGoHome,
  });

  final DispatchRequest request;
  final VoidCallback onCancel;
  final VoidCallback onGoHome;

  @override
  Widget build(BuildContext context) {
    // Quito time (UTC-5) whatever the phone's time zone.
    final at = request.scheduledAt?.toUtc().subtract(const Duration(hours: 5));
    String when = 'la hora programada';
    if (at != null) {
      const days = [
        'lunes',
        'martes',
        'miércoles',
        'jueves',
        'viernes',
        'sábado',
        'domingo'
      ];
      const months = [
        'enero',
        'febrero',
        'marzo',
        'abril',
        'mayo',
        'junio',
        'julio',
        'agosto',
        'septiembre',
        'octubre',
        'noviembre',
        'diciembre'
      ];
      when = '${days[at.weekday - 1]} ${at.day} de ${months[at.month - 1]}, '
          '${at.hour.toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')}';
    }
    return Card(
      margin: const EdgeInsets.all(12),
      elevation: 6,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Icon(Icons.event_available, size: 48, color: Colors.green),
            const SizedBox(height: 8),
            const Text(
              'Carrera programada',
              textAlign: TextAlign.center,
              style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 6),
            Text(
              'Recogida: $when',
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
            ),
            if (request.originAddress != null) ...[
              const SizedBox(height: 10),
              Text('Desde: ${request.originAddress}',
                  textAlign: TextAlign.center),
            ],
            if (request.destAddress != null)
              Text('Hasta: ${request.destAddress}',
                  textAlign: TextAlign.center),
            if (request.payableFare != null) ...[
              const SizedBox(height: 6),
              Text(
                'Tarifa: \$${request.payableFare!.toStringAsFixed(2)}',
                textAlign: TextAlign.center,
                style: const TextStyle(fontWeight: FontWeight.w700),
              ),
              if (request.promoDiscount > 0)
                Text(
                  'Promoción Ruky: −\$${request.promoDiscount.toStringAsFixed(2)} · '
                  'pagas \$${(request.payableFare! - request.promoDiscount).clamp(0, double.infinity).toStringAsFixed(2)}',
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                      fontWeight: FontWeight.w700, color: AppColors.success),
                ),
            ],
            const SizedBox(height: 10),
            const Text(
              'Buscaremos un conductor unos minutos antes de la hora y te avisaremos cuando esté asignado. Puedes cancelar sin costo antes de eso.',
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 16),
            FilledButton(onPressed: onGoHome, child: const Text('Listo')),
            TextButton(
                onPressed: onCancel,
                child: const Text('Cancelar carrera programada')),
          ],
        ),
      ),
    );
  }
}
