import 'package:flutter/material.dart';

import '../../../../app/theme/app_colors.dart';
import '../../../../app/theme/app_text_styles.dart';

/// Top view of the vehicle with tappable seats, drawn from the unit's
/// configuration ([capacity] = passengers without the driver):
///   - 4 → car with 5 seats: driver + 1 | 3
///   - 6 → van with 7 seats: driver + 1 | 3 | 2
///
/// Seat numbering follows booking-service: 1 is the front passenger seat
/// (right side; Ecuador drives on the right, so the driver sits front-left),
/// then the rear rows from left to right.
class CarSeatPicker extends StatelessWidget {
  const CarSeatPicker({
    required this.capacity,
    required this.occupied,
    required this.selected,
    required this.onToggle,
    super.key,
  });

  final int capacity;
  final Set<int> occupied;
  final Set<int> selected;
  final ValueChanged<int> onToggle;

  static const _carWidth = 272.0;
  static const _seatSize = Size(54, 58);
  static const _hood = 92.0;
  static const _trunk = 60.0;
  static const _rowHeight = 78.0;

  /// Rear rows of three seats after the front passenger seat.
  List<List<int>> get _rearRows {
    final rows = <List<int>>[];
    for (var n = 2; n <= capacity; n += 3) {
      rows.add([for (var s = n; s < n + 3 && s <= capacity; s++) s]);
    }
    return rows;
  }

  @override
  Widget build(BuildContext context) {
    final rows = _rearRows;
    final height = _hood + _rowHeight * (rows.length + 1) + _trunk;
    final isVan = capacity > 4;
    final totalSeats = capacity + 1; // + driver

    return Column(
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(
              isVan
                  ? Icons.airport_shuttle_outlined
                  : Icons.directions_car_outlined,
              size: 18,
              color: AppColors.grey700,
            ),
            const SizedBox(width: 6),
            Text(
              '${isVan ? 'Van' : 'Auto'} de $totalSeats asientos · chofer + $capacity pasajeros',
              style: AppTextStyles.bodySmall.copyWith(color: AppColors.grey700),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Center(
          child: SizedBox(
            width: _carWidth,
            height: height,
            child: CustomPaint(
              painter: _CarBodyPainter(rows: rows.length + 1, van: isVan),
              child: Padding(
                padding: const EdgeInsets.only(top: _hood, bottom: _trunk),
                child: Column(
                  children: [
                    // Front row: driver (left) + seat 1 (right).
                    SizedBox(
                      height: _rowHeight,
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                        children: [
                          const _DriverSeat(size: _seatSize),
                          if (capacity >= 1)
                            _seat(1)
                          else
                            SizedBox.fromSize(size: _seatSize),
                        ],
                      ),
                    ),
                    for (final row in rows)
                      SizedBox(
                        height: _rowHeight,
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                          children: [for (final n in row) _seat(n)],
                        ),
                      ),
                  ],
                ),
              ),
            ),
          ),
        ),
        const SizedBox(height: 12),
        const Wrap(
          alignment: WrapAlignment.center,
          spacing: 16,
          runSpacing: 8,
          children: [
            _Legend(
                color: AppColors.white,
                border: AppColors.primary,
                label: 'Libre'),
            _Legend(
                color: AppColors.primary,
                border: AppColors.primary,
                label: 'Tu asiento'),
            _Legend(
                color: AppColors.grey300,
                border: AppColors.grey500,
                label: 'Ocupado'),
          ],
        ),
      ],
    );
  }

  Widget _seat(int n) {
    final isOccupied = occupied.contains(n);
    final isSelected = !isOccupied && selected.contains(n);
    return _Seat(
      number: n,
      size: _seatSize,
      state: isOccupied
          ? _SeatState.occupied
          : isSelected
              ? _SeatState.selected
              : _SeatState.free,
      onTap: isOccupied ? null : () => onToggle(n),
    );
  }
}

enum _SeatState { free, selected, occupied }

class _Seat extends StatelessWidget {
  const _Seat({
    required this.number,
    required this.size,
    required this.state,
    this.onTap,
  });

  final int number;
  final Size size;
  final _SeatState state;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final (bg, border, fg) = switch (state) {
      _SeatState.free => (
          AppColors.white,
          AppColors.primary,
          AppColors.primary
        ),
      _SeatState.selected => (
          AppColors.primary,
          AppColors.primaryDark,
          AppColors.white
        ),
      _SeatState.occupied => (
          AppColors.grey300,
          AppColors.grey500,
          AppColors.grey700
        ),
    };
    final label = switch (state) {
      _SeatState.free => 'Asiento $number, libre',
      _SeatState.selected => 'Asiento $number, seleccionado',
      _SeatState.occupied => 'Asiento $number, ocupado',
    };

    return Semantics(
      button: onTap != null,
      selected: state == _SeatState.selected,
      label: label,
      excludeSemantics: true,
      child: GestureDetector(
        onTap: onTap,
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 150),
          width: size.width,
          height: size.height,
          decoration: BoxDecoration(
            color: bg,
            border: Border.all(color: border, width: 2),
            borderRadius: const BorderRadius.vertical(
              top: Radius.circular(16),
              bottom: Radius.circular(8),
            ),
            boxShadow: state == _SeatState.selected
                ? [
                    BoxShadow(
                        color: AppColors.primary.withValues(alpha: 0.35),
                        blurRadius: 8)
                  ]
                : null,
          ),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(
                switch (state) {
                  _SeatState.occupied => Icons.person,
                  _SeatState.selected => Icons.check_circle,
                  _SeatState.free => Icons.event_seat_outlined,
                },
                size: 22,
                color: fg,
              ),
              Text(
                '$number',
                style: AppTextStyles.labelLarge
                    .copyWith(color: fg, fontWeight: FontWeight.w700),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _DriverSeat extends StatelessWidget {
  const _DriverSeat({required this.size});

  final Size size;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Asiento del conductor',
      excludeSemantics: true,
      child: Container(
        width: size.width,
        height: size.height,
        decoration: BoxDecoration(
          color: AppColors.grey700,
          borderRadius: const BorderRadius.vertical(
            top: Radius.circular(16),
            bottom: Radius.circular(8),
          ),
        ),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(Icons.radio_button_unchecked,
                size: 22, color: AppColors.white),
            Text(
              'Chofer',
              style: AppTextStyles.labelSmall.copyWith(color: AppColors.white),
            ),
          ],
        ),
      ),
    );
  }
}

class _Legend extends StatelessWidget {
  const _Legend(
      {required this.color, required this.border, required this.label});

  final Color color;
  final Color border;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 16,
          height: 16,
          decoration: BoxDecoration(
            color: color,
            border: Border.all(color: border, width: 2),
            borderRadius: BorderRadius.circular(4),
          ),
        ),
        const SizedBox(width: 6),
        Text(label, style: AppTextStyles.bodySmall),
      ],
    );
  }
}

/// Car silhouette seen from above: body, windshield, rear window, mirrors and
/// wheels. The seats are laid over it by [CarSeatPicker].
class _CarBodyPainter extends CustomPainter {
  _CarBodyPainter({required this.rows, required this.van});

  final int rows;
  final bool van; // boxier body with sliding-door line

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final h = size.height;
    const inset = 14.0;

    final wheel = Paint()..color = AppColors.grey900;
    const wheelSize = Size(16, 44);
    for (final dy in [
      CarSeatPicker._hood - 40,
      h - CarSeatPicker._trunk - 26
    ]) {
      for (final dx in [inset - 10, w - inset - 6]) {
        canvas.drawRRect(
          RRect.fromRectAndRadius(
              Offset(dx, dy) & wheelSize, const Radius.circular(6)),
          wheel,
        );
      }
    }

    final body = RRect.fromRectAndCorners(
      Rect.fromLTWH(inset, 0, w - inset * 2, h),
      topLeft: Radius.circular(van ? 46 : 70),
      topRight: Radius.circular(van ? 46 : 70),
      bottomLeft: Radius.circular(van ? 18 : 40),
      bottomRight: Radius.circular(van ? 18 : 40),
    );
    canvas.drawRRect(body, Paint()..color = AppColors.grey100);
    canvas.drawRRect(
      body,
      Paint()
        ..color = AppColors.grey500
        ..style = PaintingStyle.stroke
        ..strokeWidth = 3,
    );

    if (van) {
      // Sliding-door rails along the middle row.
      final rail = Paint()
        ..color = AppColors.grey300
        ..strokeWidth = 3;
      final y0 = CarSeatPicker._hood + CarSeatPicker._rowHeight + 4;
      final y1 = y0 + CarSeatPicker._rowHeight - 8;
      canvas
        ..drawLine(Offset(inset + 4, y0), Offset(inset + 4, y1), rail)
        ..drawLine(Offset(w - inset - 4, y0), Offset(w - inset - 4, y1), rail);
    }

    // Mirrors.
    final mirror = Paint()..color = AppColors.grey500;
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromLTWH(inset - 12, CarSeatPicker._hood - 10, 14, 10),
        const Radius.circular(4),
      ),
      mirror,
    );
    canvas.drawRRect(
      RRect.fromRectAndRadius(
        Rect.fromLTWH(w - inset - 2, CarSeatPicker._hood - 10, 14, 10),
        const Radius.circular(4),
      ),
      mirror,
    );

    final glass = Paint()..color = const Color(0xFFB3D4F0);
    // Windshield.
    final windshield = Path()
      ..moveTo(inset + 26, CarSeatPicker._hood - 8)
      ..quadraticBezierTo(w / 2, CarSeatPicker._hood - 40, w - inset - 26,
          CarSeatPicker._hood - 8)
      ..lineTo(w - inset - 18, CarSeatPicker._hood + 2)
      ..quadraticBezierTo(
          w / 2, CarSeatPicker._hood - 26, inset + 18, CarSeatPicker._hood + 2)
      ..close();
    canvas.drawPath(windshield, glass);

    // Rear window.
    final rearY = h - CarSeatPicker._trunk + 4;
    final rear = Path()
      ..moveTo(inset + 22, rearY)
      ..quadraticBezierTo(w / 2, rearY + 14, w - inset - 22, rearY)
      ..lineTo(w - inset - 30, rearY + 18)
      ..quadraticBezierTo(w / 2, rearY + 28, inset + 30, rearY + 18)
      ..close();
    canvas.drawPath(rear, glass);

    // Headlights.
    final light = Paint()..color = AppColors.accent;
    canvas.drawOval(Rect.fromLTWH(inset + 22, 12, 26, 10), light);
    canvas.drawOval(Rect.fromLTWH(w - inset - 48, 12, 26, 10), light);
  }

  @override
  bool shouldRepaint(_CarBodyPainter oldDelegate) =>
      oldDelegate.rows != rows || oldDelegate.van != van;
}
