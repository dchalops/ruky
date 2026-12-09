import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:video_player/video_player.dart';

/// Promo video of a banner ad (panel → Publicidad), opened on tap: plays with
/// sound, tap to pause / resume, "Más información" when the ad has a link.
Future<void> showAdVideo(
  BuildContext context, {
  required String videoUrl,
  String? posterUrl,
  String? linkUrl,
  String? advertiser,
}) {
  return showDialog<void>(
    context: context,
    barrierColor: Colors.black87,
    builder: (_) => _AdVideoDialog(
      videoUrl: videoUrl,
      posterUrl: posterUrl,
      linkUrl: linkUrl,
      advertiser: advertiser,
    ),
  );
}

class _AdVideoDialog extends StatefulWidget {
  const _AdVideoDialog({
    required this.videoUrl,
    this.posterUrl,
    this.linkUrl,
    this.advertiser,
  });

  final String videoUrl;
  final String? posterUrl;
  final String? linkUrl;
  final String? advertiser;

  @override
  State<_AdVideoDialog> createState() => _AdVideoDialogState();
}

class _AdVideoDialogState extends State<_AdVideoDialog> {
  late final VideoPlayerController _video =
      VideoPlayerController.networkUrl(Uri.parse(widget.videoUrl));
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _video.initialize().then((_) {
      if (!mounted) return;
      setState(() {});
      _video.play();
    }).catchError((Object _) {
      if (mounted) setState(() => _failed = true);
    });
    _video.addListener(_onTick);
  }

  void _onTick() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _video
      ..removeListener(_onTick)
      ..dispose();
    super.dispose();
  }

  void _togglePlay() {
    if (!_video.value.isInitialized) return;
    final v = _video.value;
    if (v.isPlaying) {
      _video.pause();
    } else {
      // Ended → start over.
      if (v.position >= v.duration) _video.seekTo(Duration.zero);
      _video.play();
    }
  }

  Future<void> _openLink() async {
    final uri = Uri.tryParse(widget.linkUrl ?? '');
    if (uri != null) await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  @override
  Widget build(BuildContext context) {
    final v = _video.value;
    final ready = v.isInitialized;
    final size = MediaQuery.sizeOf(context);
    final aspect = ready && v.aspectRatio > 0 ? v.aspectRatio : 9 / 16;
    // Fit the video in ~80 % of the screen height, keeping its shape.
    var height = size.height * 0.78;
    var width = height * aspect;
    if (width > size.width - 32) {
      width = size.width - 32;
      height = width / aspect;
    }
    final link = widget.linkUrl?.trim();

    return Dialog(
      backgroundColor: Colors.transparent,
      insetPadding: const EdgeInsets.all(16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Align(
            alignment: Alignment.centerRight,
            child: IconButton(
              tooltip: 'Cerrar',
              icon: const Icon(Icons.close, color: Colors.white, size: 28),
              onPressed: () => Navigator.of(context).pop(),
            ),
          ),
          ClipRRect(
            borderRadius: BorderRadius.circular(16),
            child: SizedBox(
              width: width,
              height: height,
              child: GestureDetector(
                onTap: _togglePlay,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    const ColoredBox(color: Colors.black),
                    if (!ready && widget.posterUrl != null)
                      Image.network(widget.posterUrl!, fit: BoxFit.contain),
                    if (ready)
                      FittedBox(
                        fit: BoxFit.contain,
                        child: SizedBox(
                          width: v.size.width,
                          height: v.size.height,
                          child: VideoPlayer(_video),
                        ),
                      ),
                    if (_failed)
                      const Center(
                        child: Padding(
                          padding: EdgeInsets.all(24),
                          child: Text(
                            'No se pudo reproducir el video. Revisa tu conexión.',
                            textAlign: TextAlign.center,
                            style: TextStyle(color: Colors.white),
                          ),
                        ),
                      )
                    else if (!ready || v.isBuffering)
                      const Center(
                        child: CircularProgressIndicator(color: Colors.white),
                      )
                    else if (!v.isPlaying)
                      const Center(
                        child: Icon(Icons.play_circle_fill,
                            color: Colors.white, size: 72),
                      ),
                    if (ready)
                      Positioned(
                        left: 0,
                        right: 0,
                        bottom: 0,
                        child: VideoProgressIndicator(
                          _video,
                          allowScrubbing: true,
                          colors: const VideoProgressColors(
                            playedColor: Colors.white,
                            bufferedColor: Colors.white38,
                            backgroundColor: Colors.white12,
                          ),
                        ),
                      ),
                    if (ready)
                      Positioned(
                        top: 8,
                        right: 8,
                        child: IconButton.filledTonal(
                          tooltip:
                              v.volume == 0 ? 'Activar sonido' : 'Silenciar',
                          icon: Icon(
                            v.volume == 0 ? Icons.volume_off : Icons.volume_up,
                          ),
                          onPressed: () =>
                              _video.setVolume(v.volume == 0 ? 1 : 0),
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
          if (widget.advertiser?.isNotEmpty == true || link?.isNotEmpty == true)
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  if (widget.advertiser?.isNotEmpty == true)
                    Flexible(
                      child: Text(
                        widget.advertiser!,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(color: Colors.white70),
                      ),
                    ),
                  if (link?.isNotEmpty == true) ...[
                    const SizedBox(width: 12),
                    FilledButton.icon(
                      onPressed: _openLink,
                      icon: const Icon(Icons.open_in_new, size: 18),
                      label: const Text('Más información'),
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
