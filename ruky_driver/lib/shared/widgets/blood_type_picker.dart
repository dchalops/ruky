import 'package:flutter/material.dart';

/// Blood types accepted by user-service (`PATCH /users/me`, `/drivers/me`).
const bloodTypes = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'];

/// Blood type chips plus "No lo sé" (null). Shown to Ruky's support team in
/// an emergency; optional and editable any time from the profile.
class BloodTypePicker extends StatelessWidget {
  const BloodTypePicker({
    required this.value,
    required this.onChanged,
    super.key,
  });

  final String? value;
  final ValueChanged<String?> onChanged;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            Icon(Icons.bloodtype_outlined,
                size: 20, color: theme.colorScheme.error),
            const SizedBox(width: 6),
            Text('Tipo de sangre', style: theme.textTheme.titleSmall),
          ],
        ),
        const SizedBox(height: 4),
        Text(
          'Opcional. Solo lo ve el equipo de Ruky si hay una emergencia.',
          style: theme.textTheme.bodySmall,
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 4,
          children: [
            for (final t in bloodTypes)
              ChoiceChip(
                label: Text(t),
                selected: value == t,
                onSelected: (_) => onChanged(t),
              ),
            ChoiceChip(
              label: const Text('No lo sé'),
              selected: value == null,
              onSelected: (_) => onChanged(null),
            ),
          ],
        ),
      ],
    );
  }
}
