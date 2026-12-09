// Replaces the placeholder `1 + 1` test. Covers the shared empty/error state
// widgets used across the passenger app screens.

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:ruky_app/shared/widgets/empty_state.dart';
import 'package:ruky_app/shared/widgets/error_state.dart';

// The test font (Ahem) renders every glyph as a full em square, much wider
// than Inter, so fixed-width buttons would report a false overflow. Scale the
// text down to keep layout comparable to the real app.
Widget _wrap(Widget child) => MaterialApp(
      builder: (context, app) => MediaQuery(
        data: MediaQuery.of(context)
            .copyWith(textScaler: const TextScaler.linear(0.7)),
        child: app!,
      ),
      home: Scaffold(body: child),
    );

void main() {
  testWidgets('EmptyState.variant shows the Spanish copy and action',
      (tester) async {
    var tapped = false;
    await tester.pumpWidget(
      _wrap(
        EmptyState.variant(
          EmptyVariant.emptyHistory,
          actionLabel: 'Reservar',
          onAction: () => tapped = true,
        ),
      ),
    );

    expect(find.text('Sin viajes'), findsOneWidget);
    expect(find.text('Aún no has realizado ningún viaje'), findsOneWidget);
    expect(find.byIcon(Icons.history), findsOneWidget);

    await tester.tap(find.text('Reservar'));
    expect(tapped, isTrue);
  });

  testWidgets('EmptyState hides the action without a callback',
      (tester) async {
    await tester.pumpWidget(
      _wrap(const EmptyState(message: 'Nada por aquí', actionLabel: 'Ir')),
    );

    expect(find.text('Nada por aquí'), findsOneWidget);
    expect(find.byType(OutlinedButton), findsNothing);
  });

  testWidgets('ErrorState shows retry only when onRetry is set',
      (tester) async {
    var retries = 0;
    await tester.pumpWidget(
      _wrap(ErrorState(message: 'Sin conexión', onRetry: () => retries++)),
    );

    expect(find.text('Sin conexión'), findsOneWidget);
    await tester.tap(find.text('Reintentar'));
    expect(retries, 1);

    await tester.pumpWidget(_wrap(const ErrorState(message: 'Sin conexión')));
    expect(find.text('Reintentar'), findsNothing);
  });
}
