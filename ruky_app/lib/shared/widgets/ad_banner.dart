import 'dart:async';
import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app/di/providers.dart';
import '../../app/theme/app_colors.dart';
import 'ad_video_dialog.dart';
import '../../core/config/env.dart';

/// An ad sold by Ruky (panel → Publicidad), catalog `GET /api/v1/ads`.
class AppAd {
  const AppAd(
      {required this.id,
      required this.imageUrl,
      this.videoUrl,
      this.linkUrl,
      this.advertiser});

  final String id;
  final String imageUrl;

  /// Promo video: the banner shows [imageUrl] with a play button and the
  /// video opens in a dialog on tap.
  final String? videoUrl;
  final String? linkUrl;
  final String? advertiser;
}

final adsProvider = FutureProvider.autoDispose
    .family<List<AppAd>, String>((ref, placement) async {
  try {
    final res = await ref.watch(dioProvider).get<Map<String, dynamic>>(
        '/api/v1/ads',
        queryParameters: {'placement': placement});
    return [
      for (final a in (res.data?['data'] as List? ?? const [])
          .cast<Map<String, dynamic>>())
        AppAd(
          id: a['id'] as String,
          imageUrl: Env.resolveUrl(a['imageUrl'] as String? ?? ''),
          videoUrl: (a['videoUrl'] as String?)?.isNotEmpty == true
              ? Env.resolveUrl(a['videoUrl'] as String)
              : null,
          linkUrl: a['linkUrl'] as String?,
          advertiser: a['advertiser'] as String?,
        ),
    ];
  } on Object {
    return const []; // ads never break a screen
  }
});

/// Rotating ad banner (3:1) labelled "Publicidad". Counts one impression
/// per ad shown and the taps; hidden when there are no active ads.
class AdBanner extends ConsumerStatefulWidget {
  const AdBanner(
      {required this.placement,
      this.padding = const EdgeInsets.fromLTRB(16, 12, 16, 0),
      super.key});

  /// HOME_BANNER | TRIPS_BANNER
  final String placement;
  final EdgeInsets padding;

  @override
  ConsumerState<AdBanner> createState() => _AdBannerState();
}

class _AdBannerState extends ConsumerState<AdBanner> {
  final _controller = PageController();
  final _seen = <String>{};
  Timer? _timer;
  int _page = 0;

  @override
  void dispose() {
    _timer?.cancel();
    _controller.dispose();
    super.dispose();
  }

  void _impression(AppAd ad) {
    if (!_seen.add(ad.id)) return;
    ref
        .read(dioProvider)
        .post<void>('/api/v1/ads/${ad.id}/impression')
        .ignore();
  }

  Future<void> _open(AppAd ad) async {
    ref.read(dioProvider).post<void>('/api/v1/ads/${ad.id}/click').ignore();
    final video = ad.videoUrl;
    if (video != null) {
      // Hold the rotation while the video is open.
      _timer?.cancel();
      _timer = null;
      await showAdVideo(
        context,
        videoUrl: video,
        posterUrl: ad.imageUrl,
        linkUrl: ad.linkUrl,
        advertiser: ad.advertiser,
      );
      if (mounted) setState(() {}); // build() restarts the rotation
      return;
    }
    final uri = Uri.tryParse(ad.linkUrl ?? '');
    if (uri != null) await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  void _autoplay(int count) {
    _timer?.cancel();
    if (count < 2) return;
    _timer = Timer.periodic(const Duration(seconds: 6), (_) {
      if (!_controller.hasClients) return;
      _controller.animateToPage(
        (_page + 1) % count,
        duration: const Duration(milliseconds: 400),
        curve: Curves.easeOut,
      );
    });
  }

  @override
  Widget build(BuildContext context) {
    final ads =
        ref.watch(adsProvider(widget.placement)).valueOrNull ?? const <AppAd>[];
    if (ads.isEmpty) return const SizedBox.shrink();
    if (_timer == null) _autoplay(ads.length);
    _impression(ads[_page.clamp(0, ads.length - 1)]);
    return Padding(
      padding: widget.padding,
      child: AspectRatio(
        aspectRatio: 3,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(16),
          child: Stack(
            children: [
              PageView.builder(
                controller: _controller,
                itemCount: ads.length,
                onPageChanged: (i) {
                  setState(() => _page = i);
                  _impression(ads[i]);
                },
                itemBuilder: (_, i) => GestureDetector(
                  onTap: ads[i].linkUrl == null && ads[i].videoUrl == null
                      ? null
                      : () => _open(ads[i]),
                  child: ads[i].videoUrl != null
                      ? _VideoAdTile(ad: ads[i])
                      : Image.network(
                          ads[i].imageUrl,
                          fit: BoxFit.cover,
                          errorBuilder: (_, __, ___) =>
                              Container(color: AppColors.grey100),
                        ),
                ),
              ),
              Positioned(
                top: 6,
                left: 6,
                child: Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                  decoration: BoxDecoration(
                    color: Colors.black.withValues(alpha: 0.45),
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: const Text('Publicidad',
                      style: TextStyle(color: Colors.white, fontSize: 10)),
                ),
              ),
              if (ads.length > 1)
                Positioned(
                  bottom: 6,
                  right: 0,
                  left: 0,
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      for (var i = 0; i < ads.length; i++)
                        Container(
                          width: 6,
                          height: 6,
                          margin: const EdgeInsets.symmetric(horizontal: 2),
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: Colors.white
                                .withValues(alpha: i == _page ? 1 : 0.5),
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

/// Banner face of a video ad: the whole poster (vertical videos too) over a
/// blurred copy of itself, with a play button.
class _VideoAdTile extends StatelessWidget {
  const _VideoAdTile({required this.ad});

  final AppAd ad;

  @override
  Widget build(BuildContext context) {
    Widget poster(BoxFit fit) => Image.network(
          ad.imageUrl,
          fit: fit,
          errorBuilder: (_, __, ___) => const SizedBox.shrink(),
        );
    return Stack(
      fit: StackFit.expand,
      children: [
        Container(color: Colors.black87),
        ImageFiltered(
          imageFilter: ImageFilter.blur(sigmaX: 18, sigmaY: 18),
          child: Opacity(opacity: 0.7, child: poster(BoxFit.cover)),
        ),
        poster(BoxFit.contain),
        Center(
          child: Container(
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: Colors.black.withValues(alpha: 0.45),
            ),
            padding: const EdgeInsets.all(6),
            child: const Icon(Icons.play_arrow_rounded,
                color: Colors.white, size: 40),
          ),
        ),
        Positioned(
          right: 8,
          bottom: 8,
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
            decoration: BoxDecoration(
              color: Colors.black.withValues(alpha: 0.55),
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Text('Ver video',
                style: TextStyle(color: Colors.white, fontSize: 11)),
          ),
        ),
      ],
    );
  }
}
