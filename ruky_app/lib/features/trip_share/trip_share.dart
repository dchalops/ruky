import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:share_plus/share_plus.dart';

import '../../app/di/providers.dart';
import '../../app/theme/app_colors.dart';
import '../../core/config/env.dart';
import '../booking/data/datasources/booking_remote_datasource.dart';
import '../booking/presentation/providers/booking_provider.dart';
import '../profile/presentation/providers/profile_provider.dart';

/// A point shown on the public share page.
class SharePoint {
  const SharePoint(this.label, this.lat, this.lng);

  final String label;
  final double lat;
  final double lng;

  Map<String, Object> toJson() => {'label': label, 'lat': lat, 'lng': lng};
}

/// "Compartir viaje": creates a public live-tracking link (location-service
/// `POST /api/v1/locations/shares`) and opens the system share sheet
/// (WhatsApp, SMS, …). The link shows the driver on a map until the trip
/// ends; the server checks the trip belongs to the passenger.
Future<void> shareTripLink(
  BuildContext context,
  WidgetRef ref, {
  required String kind, // BOOKING | RIDE
  required String id,
  String? title,
  String? driverName,
  String? vehicle,
  String? plate,
  SharePoint? origin,
  SharePoint? destination,
}) async {
  final messenger = ScaffoldMessenger.of(context);
  messenger.showSnackBar(
    const SnackBar(
        content: Text('Creando enlace para compartir…'),
        duration: Duration(seconds: 2)),
  );
  try {
    String? sharedBy;
    try {
      sharedBy = (await ref.read(currentUserProvider.future)).firstName;
    } on Object {
      sharedBy = null;
    }
    final res = await ref.read(dioProvider).post<Map<String, dynamic>>(
      '/api/v1/locations/shares',
      data: {
        'kind': kind,
        'id': id,
        if (sharedBy != null) 'sharedBy': sharedBy,
        if (title != null) 'title': title,
        if (driverName != null) 'driverName': driverName,
        if (vehicle != null) 'vehicle': vehicle,
        if (plate != null) 'plate': plate,
        if (origin != null) 'origin': origin.toJson(),
        if (destination != null) 'destination': destination.toJson(),
      },
    );
    final url = '${Env.apiBaseUrl}${res.data!['path']}';
    messenger.hideCurrentSnackBar();
    await Share.share(
      'Sigue mi viaje en Ruky en tiempo real'
      '${title != null ? ' ($title)' : ''}:\n$url\n\n'
      'Verás dónde va el vehículo hasta que termine el viaje.',
      subject: 'Mi viaje en Ruky',
    );
  } on Exception catch (e) {
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
            content: Text(bookingErrorMessage(e)),
            backgroundColor: AppColors.error),
      );
  }
}

/// Shared-route booking: route, stops, driver and plate come from the
/// booking detail.
Future<void> shareBookingTrip(
    BuildContext context, WidgetRef ref, String bookingId) async {
  String? title;
  String? driverName;
  String? plate;
  String? from;
  String? to;
  SharePoint? origin;
  SharePoint? destination;
  try {
    final repo = ref.read(bookingRepositoryProvider);
    final b = await repo.getBooking(bookingId);
    title = b.routeName;
    driverName = b.driverName;
    plate = b.vehiclePlate;
    from = b.boardingStopName;
    to = b.alightingStopName;
    // Pickup / drop-off pins on the shared page (stops are cached by enrich).
    final stops = await repo.getRouteStops(b.routeId);
    SharePoint? point(String stopId) {
      for (final s in stops) {
        if (s.id == stopId && s.lat != null && s.lng != null) {
          return SharePoint(s.name, s.lat!, s.lng!);
        }
      }
      return null;
    }

    origin = point(b.boardingStopId);
    destination = point(b.alightingStopId);
  } on Object {
    // Share anyway: the page still shows the live position.
  }
  if (!context.mounted) return;
  await shareTripLink(
    context,
    ref,
    kind: 'BOOKING',
    id: bookingId,
    title: [
      if (title != null) title,
      if (from != null && to != null) '$from → $to',
    ].join(' · ').ifEmpty(null),
    driverName: driverName,
    plate: plate,
    origin: origin,
    destination: destination,
  );
}

/// Circular "share" button for the tracking screens' top bar.
class ShareTripButton extends StatelessWidget {
  const ShareTripButton({required this.onPressed, super.key});

  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) {
    return CircleAvatar(
      backgroundColor: AppColors.white,
      child: IconButton(
        tooltip: 'Compartir viaje',
        icon: const Icon(Icons.share_location, color: AppColors.primary),
        onPressed: onPressed,
      ),
    );
  }
}

extension on String {
  String? ifEmpty(String? fallback) => isEmpty ? fallback : this;
}
