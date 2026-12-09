import 'package:flutter/material.dart';

const _months = [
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
  'diciembre',
];
const _daysInMonth = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/// "03-25" → "25 de marzo"; null/invalid → null.
String? formatBirthday(String? mmdd) {
  final p = _parse(mmdd);
  if (p == null) return null;
  return '${p.$2} de ${_months[p.$1 - 1]}';
}

(int, int)? _parse(String? mmdd) {
  final m = RegExp(r'^(\d{2})-(\d{2})$').firstMatch(mmdd ?? '');
  if (m == null) return null;
  final month = int.parse(m.group(1)!);
  final day = int.parse(m.group(2)!);
  if (month < 1 || month > 12 || day < 1 || day > _daysInMonth[month - 1]) {
    return null;
  }
  return (month, day);
}

String _two(int n) => n.toString().padLeft(2, '0');

/// Birthday without the year (user-service `birthday`, "MM-DD"): day and
/// month dropdowns plus "Quitar". [onChanged] gets "MM-DD" or null.
class BirthdayPicker extends StatefulWidget {
  const BirthdayPicker({
    required this.value,
    required this.onChanged,
    super.key,
  });

  final String? value;
  final ValueChanged<String?> onChanged;

  @override
  State<BirthdayPicker> createState() => _BirthdayPickerState();
}

class _BirthdayPickerState extends State<BirthdayPicker> {
  int? _day;
  int? _month;

  @override
  void initState() {
    super.initState();
    _load(widget.value);
  }

  @override
  void didUpdateWidget(BirthdayPicker old) {
    super.didUpdateWidget(old);
    if (old.value != widget.value && widget.value != _current()) {
      _load(widget.value);
    }
  }

  void _load(String? v) {
    final p = _parse(v);
    _month = p?.$1;
    _day = p?.$2;
  }

  String? _current() => _day != null && _month != null
      ? '${_two(_month!)}-${_two(_day!)}'
      : null;

  void _set({int? day, int? month}) {
    setState(() {
      if (month != null) {
        _month = month;
        // 31 de abril → 30 de abril
        if (_day != null && _day! > _daysInMonth[month - 1]) {
          _day = _daysInMonth[month - 1];
        }
      }
      if (day != null) _day = day;
    });
    final v = _current();
    if (v != null) widget.onChanged(v);
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final maxDay = _month != null ? _daysInMonth[_month! - 1] : 31;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Icon(Icons.cake_outlined, size: 20, color: theme.colorScheme.primary),
            const SizedBox(width: 6),
            Text('Cumpleaños', style: theme.textTheme.titleSmall),
          ],
        ),
        const SizedBox(height: 4),
        Text(
          'Opcional. Solo día y mes, sin el año.',
          style: theme.textTheme.bodySmall,
        ),
        const SizedBox(height: 8),
        Row(
          children: [
            SizedBox(
              width: 96,
              child: DropdownButtonFormField<int>(
                // ignore: deprecated_member_use
                value: _day,
                isExpanded: true,
                decoration: const InputDecoration(
                  labelText: 'Día',
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
                items: [
                  for (var d = 1; d <= maxDay; d++)
                    DropdownMenuItem(value: d, child: Text('$d')),
                ],
                onChanged: (d) => _set(day: d),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: DropdownButtonFormField<int>(
                // ignore: deprecated_member_use
                value: _month,
                isExpanded: true,
                decoration: const InputDecoration(
                  labelText: 'Mes',
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
                items: [
                  for (var m = 1; m <= 12; m++)
                    DropdownMenuItem(value: m, child: Text(_months[m - 1])),
                ],
                onChanged: (m) => _set(month: m),
              ),
            ),
            if (_day != null || _month != null)
              IconButton(
                tooltip: 'Quitar',
                icon: const Icon(Icons.close),
                onPressed: () {
                  setState(() {
                    _day = null;
                    _month = null;
                  });
                  widget.onChanged(null);
                },
              ),
          ],
        ),
      ],
    );
  }
}
