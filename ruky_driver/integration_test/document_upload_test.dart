import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:mocktail/mocktail.dart';

import 'package:ruky_driver/app/app.dart';
import 'package:ruky_driver/app/di/providers.dart';
import 'package:ruky_driver/core/storage/secure_storage.dart';
import 'package:ruky_driver/features/auth_driver/data/datasources/auth_driver_remote_datasource.dart';
import 'package:ruky_driver/features/auth_driver/domain/entities/driver.dart';
import 'package:ruky_driver/features/documents/data/datasources/documents_remote_datasource.dart';
import 'package:ruky_driver/features/documents/domain/entities/driver_document.dart';

class MockTokenStorage extends Mock implements TokenStorage {}

class MockAuthDriverDatasource extends Mock
    implements AuthDriverRemoteDatasource {}

class MockDocumentsDatasource extends Mock
    implements DocumentsRemoteDatasource {}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  late MockTokenStorage mockToken;
  late MockAuthDriverDatasource mockAuth;
  late MockDocumentsDatasource mockDocs;

  const pendingDriver = Driver(
    id: 'd-1',
    phone: '+593999999999',
    firstName: 'Carlos',
    lastName: 'Pérez',
    role: 'DRIVER',
    kycStatus: 'PENDING',
  );

  final testDocs = [
    DriverDocument(
      id: 'doc-1',
      type: 'LICENSE',
      status: 'APPROVED',
      uploadedAt: DateTime.now(),
    ),
    DriverDocument(
      id: 'doc-2',
      type: 'ID_CARD',
      status: 'APPROVED',
      uploadedAt: DateTime.now(),
    ),
    DriverDocument(
      id: 'doc-3',
      type: 'VEHICLE_REGISTRATION',
      status: 'REJECTED',
      rejectionReason: 'Imagen borrosa',
      uploadedAt: DateTime.now(),
    ),
    const DriverDocument(
      id: 'doc-4',
      type: 'INSURANCE',
      status: 'NOT_UPLOADED',
    ),
    DriverDocument(
      id: 'doc-5',
      type: 'CRIMINAL_RECORD',
      status: 'PENDING',
      uploadedAt: DateTime.now(),
    ),
    const DriverDocument(
      id: 'doc-6',
      type: 'PHOTO',
      status: 'NOT_UPLOADED',
    ),
  ];

  setUp(() {
    mockToken = MockTokenStorage();
    mockAuth = MockAuthDriverDatasource();
    mockDocs = MockDocumentsDatasource();

    when(() => mockToken.hasTokens()).thenAnswer((_) async => true);
    when(() => mockToken.getAccessToken()).thenAnswer((_) async => 'token');
    when(() => mockAuth.getProfile()).thenAnswer((_) async => pendingDriver);
    when(() => mockDocs.getDocuments()).thenAnswer((_) async => testDocs);
  });

  testWidgets('document upload: shows all 6 document types with statuses',
      (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          tokenStorageProvider.overrideWithValue(mockToken),
          authDriverDatasourceProvider.overrideWithValue(mockAuth),
          documentsDatasourceProvider.overrideWithValue(mockDocs),
        ],
        child: const RukyDriverApp(),
      ),
    );

    await tester.pumpAndSettle(const Duration(seconds: 2));

    // Should redirect to pending KYC
    expect(find.text('Verificación pendiente'), findsOneWidget);

    // Navigate to documents
    await tester.tap(find.text('Ver documentos'));
    await tester.pumpAndSettle();

    // Should show all document types
    expect(find.text('Licencia de conducir'), findsOneWidget);
    expect(find.text('Cédula de identidad'), findsOneWidget);
    expect(find.text('Matrícula vehicular'), findsOneWidget);
    expect(find.text('Seguro vehicular'), findsOneWidget);
    expect(find.text('Antecedentes penales'), findsOneWidget);
    expect(find.text('Foto de perfil'), findsOneWidget);

    // Should show statuses
    expect(find.text('Aprobado'), findsNWidgets(2));
    expect(find.text('Rechazado'), findsOneWidget);
    expect(find.text('No subido'), findsNWidgets(2));
    expect(find.text('En revisión'), findsOneWidget);

    // Should show rejection reason
    expect(find.text('Imagen borrosa'), findsOneWidget);

    // Upload buttons for rejected/not-uploaded (4 items)
    expect(find.byIcon(Icons.camera_alt), findsNWidgets(4));
  });
}
