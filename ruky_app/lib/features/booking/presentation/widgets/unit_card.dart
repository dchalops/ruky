import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../../../core/config/env.dart';
import '../../domain/entities/booking_flow.dart';

/// The unit serving the trip: vehicle photo, model, plate and the driver.
class UnitCard extends StatelessWidget {
  const UnitCard({required this.unit, super.key});

  final UnitInfo unit;

  @override
  Widget build(BuildContext context) {
    final vehicle = unit.vehicle;
    final driver = unit.driver;

    return Card(
      clipBehavior: Clip.antiAlias,
      margin: EdgeInsets.zero,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (vehicle != null)
            AspectRatio(
              aspectRatio: 16 / 9,
              child: vehicle.photoUrl != null && vehicle.photoUrl!.isNotEmpty
                  ? CachedNetworkImage(
                      imageUrl: Env.resolveUrl(vehicle.photoUrl!),
                      fit: BoxFit.cover,
                      placeholder: (_, __) =>
                          const _PhotoPlaceholder(loading: true),
                      errorWidget: (_, __, ___) => const _PhotoPlaceholder(),
                    )
                  : const _PhotoPlaceholder(),
            ),
          Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (vehicle != null) ...[
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          [
                            vehicle.title,
                            if (vehicle.year != null) '${vehicle.year}',
                          ].join(' '),
                          style: AppTextStyles.titleMedium,
                        ),
                      ),
                      _PlateChip(plate: vehicle.plate),
                    ],
                  ),
                  if (vehicle.color.isNotEmpty) ...[
                    const SizedBox(height: 2),
                    Text('Color ${vehicle.color.toLowerCase()}',
                        style: AppTextStyles.bodySmall),
                  ],
                ],
                if (driver != null) ...[
                  const Divider(height: 24),
                  Row(
                    children: [
                      _DriverAvatar(driver: driver),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('Conductor', style: AppTextStyles.bodySmall),
                            Text(driver.displayName,
                                style: AppTextStyles.titleMedium),
                          ],
                        ),
                      ),
                      if (driver.rating != null)
                        Column(
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                const Icon(Icons.star_rounded,
                                    color: AppColors.accent, size: 20),
                                Text(
                                  driver.rating!.toStringAsFixed(1),
                                  style: AppTextStyles.titleMedium,
                                ),
                              ],
                            ),
                            Text('${driver.totalTrips} viajes',
                                style: AppTextStyles.bodySmall),
                          ],
                        ),
                    ],
                  ),
                ],
                if (unit.tentative) ...[
                  const SizedBox(height: 12),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Icon(Icons.info_outline,
                          size: 16, color: AppColors.grey700),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          'Unidad prevista para este horario; se confirma al reservar.',
                          style: AppTextStyles.bodySmall
                              .copyWith(color: AppColors.grey700),
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _PhotoPlaceholder extends StatelessWidget {
  const _PhotoPlaceholder({this.loading = false});

  final bool loading;

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: AppColors.grey100,
      child: Center(
        child: loading
            ? const CircularProgressIndicator(strokeWidth: 2)
            : const Icon(Icons.directions_car_filled,
                size: 64, color: AppColors.grey500),
      ),
    );
  }
}

class _PlateChip extends StatelessWidget {
  const _PlateChip({required this.plate});

  final String plate;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: const Color(0xFFFFF9C4),
        border: Border.all(color: AppColors.grey900, width: 1.5),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        plate,
        style: AppTextStyles.labelLarge.copyWith(
          fontWeight: FontWeight.w800,
          letterSpacing: 1,
          color: AppColors.grey900,
        ),
      ),
    );
  }
}

class _DriverAvatar extends StatelessWidget {
  const _DriverAvatar({required this.driver});

  final UnitDriver driver;

  @override
  Widget build(BuildContext context) {
    final url = driver.avatarUrl;
    return CircleAvatar(
      radius: 24,
      backgroundColor: AppColors.primary,
      foregroundImage: url != null && url.isNotEmpty
          ? CachedNetworkImageProvider(Env.resolveUrl(url))
          : null,
      child: Text(
        driver.initials,
        style: AppTextStyles.titleMedium.copyWith(color: AppColors.white),
      ),
    );
  }
}
