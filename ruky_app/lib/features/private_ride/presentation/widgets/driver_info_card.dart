import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';
import '../../domain/entities/dispatch_request.dart';

class DriverInfoCard extends StatelessWidget {
  const DriverInfoCard({
    required this.driver,
    required this.vehicle,
    this.pickupETASeconds,
    this.showCallButton = true,
    super.key,
  });

  final DriverInfo driver;
  final VehicleInfo vehicle;
  final int? pickupETASeconds;
  final bool showCallButton;

  Future<void> _callDriver() async {
    if (driver.phone == null) return;
    final uri = Uri(scheme: 'tel', path: driver.phone);
    if (await canLaunchUrl(uri)) {
      await launchUrl(uri);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.white,
        borderRadius: BorderRadius.circular(16),
        boxShadow: [
          BoxShadow(
            color: AppColors.black.withValues(alpha: 0.08),
            blurRadius: 8,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              // Avatar
              CircleAvatar(
                radius: 28,
                backgroundColor: AppColors.grey200,
                child: driver.photoUrl.isNotEmpty
                    ? ClipOval(
                        child: CachedNetworkImage(
                          imageUrl: driver.photoUrl,
                          width: 56,
                          height: 56,
                          fit: BoxFit.cover,
                          placeholder: (_, __) => const Icon(
                            Icons.person,
                            size: 32,
                            color: AppColors.grey500,
                          ),
                          errorWidget: (_, __, ___) => const Icon(
                            Icons.person,
                            size: 32,
                            color: AppColors.grey500,
                          ),
                        ),
                      )
                    : const Icon(
                        Icons.person,
                        size: 32,
                        color: AppColors.grey500,
                      ),
              ),
              const SizedBox(width: 12),

              // Name + rating
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      driver.name,
                      style: AppTextStyles.titleMedium,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: 2),
                    Row(
                      children: [
                        ...List.generate(5, (i) {
                          final starValue = i + 1;
                          if (driver.rating >= starValue) {
                            return const Icon(
                              Icons.star,
                              size: 16,
                              color: AppColors.warning,
                            );
                          } else if (driver.rating >= starValue - 0.5) {
                            return const Icon(
                              Icons.star_half,
                              size: 16,
                              color: AppColors.warning,
                            );
                          }
                          return const Icon(
                            Icons.star_border,
                            size: 16,
                            color: AppColors.grey300,
                          );
                        }),
                        const SizedBox(width: 4),
                        Text(
                          driver.rating.toStringAsFixed(1),
                          style: AppTextStyles.bodySmall.copyWith(
                            color: AppColors.grey700,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),

              // Call button
              if (showCallButton && driver.phone != null)
                IconButton(
                  onPressed: _callDriver,
                  icon: const Icon(Icons.phone, color: AppColors.primary),
                  style: IconButton.styleFrom(
                    backgroundColor: AppColors.primary.withValues(alpha: 0.1),
                  ),
                ),
            ],
          ),

          const SizedBox(height: 12),
          const Divider(height: 1),
          const SizedBox(height: 12),

          // Vehicle info
          Row(
            children: [
              const Icon(
                Icons.directions_car,
                size: 20,
                color: AppColors.grey700,
              ),
              const SizedBox(width: 8),
              Text(
                '${vehicle.color} ${vehicle.model}',
                style: AppTextStyles.bodyMedium,
              ),
              const Spacer(),
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 10,
                  vertical: 4,
                ),
                decoration: BoxDecoration(
                  color: AppColors.grey100,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: AppColors.grey300),
                ),
                child: Text(
                  vehicle.plate,
                  style: AppTextStyles.labelLarge.copyWith(
                    color: AppColors.black,
                    letterSpacing: 1,
                  ),
                ),
              ),
            ],
          ),

          // ETA countdown
          if (pickupETASeconds != null && pickupETASeconds! > 0) ...[
            const SizedBox(height: 12),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(vertical: 8),
              decoration: BoxDecoration(
                color: AppColors.info.withValues(alpha: 0.08),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  const Icon(
                    Icons.access_time,
                    size: 18,
                    color: AppColors.info,
                  ),
                  const SizedBox(width: 6),
                  Text(
                    'Llega en ${(pickupETASeconds! / 60).ceil()} min',
                    style: AppTextStyles.labelLarge.copyWith(
                      color: AppColors.info,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }
}
