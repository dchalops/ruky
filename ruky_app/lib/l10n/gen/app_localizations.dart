import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:intl/intl.dart' as intl;

import 'app_localizations_en.dart';
import 'app_localizations_es.dart';

// ignore_for_file: type=lint

/// Callers can lookup localized strings with an instance of AppLocalizations
/// returned by `AppLocalizations.of(context)`.
///
/// Applications need to include `AppLocalizations.delegate()` in their app's
/// `localizationDelegates` list, and the locales they support in the app's
/// `supportedLocales` list. For example:
///
/// ```dart
/// import 'gen/app_localizations.dart';
///
/// return MaterialApp(
///   localizationsDelegates: AppLocalizations.localizationsDelegates,
///   supportedLocales: AppLocalizations.supportedLocales,
///   home: MyApplicationHome(),
/// );
/// ```
///
/// ## Update pubspec.yaml
///
/// Please make sure to update your pubspec.yaml to include the following
/// packages:
///
/// ```yaml
/// dependencies:
///   # Internationalization support.
///   flutter_localizations:
///     sdk: flutter
///   intl: any # Use the pinned version from flutter_localizations
///
///   # Rest of dependencies
/// ```
///
/// ## iOS Applications
///
/// iOS applications define key application metadata, including supported
/// locales, in an Info.plist file that is built into the application bundle.
/// To configure the locales supported by your app, you’ll need to edit this
/// file.
///
/// First, open your project’s ios/Runner.xcworkspace Xcode workspace file.
/// Then, in the Project Navigator, open the Info.plist file under the Runner
/// project’s Runner folder.
///
/// Next, select the Information Property List item, select Add Item from the
/// Editor menu, then select Localizations from the pop-up menu.
///
/// Select and expand the newly-created Localizations item then, for each
/// locale your application supports, add a new item and select the locale
/// you wish to add from the pop-up menu in the Value field. This list should
/// be consistent with the languages listed in the AppLocalizations.supportedLocales
/// property.
abstract class AppLocalizations {
  AppLocalizations(String locale)
      : localeName = intl.Intl.canonicalizedLocale(locale.toString());

  final String localeName;

  static AppLocalizations? of(BuildContext context) {
    return Localizations.of<AppLocalizations>(context, AppLocalizations);
  }

  static const LocalizationsDelegate<AppLocalizations> delegate =
      _AppLocalizationsDelegate();

  /// A list of this localizations delegate along with the default localizations
  /// delegates.
  ///
  /// Returns a list of localizations delegates containing this delegate along with
  /// GlobalMaterialLocalizations.delegate, GlobalCupertinoLocalizations.delegate,
  /// and GlobalWidgetsLocalizations.delegate.
  ///
  /// Additional delegates can be added by appending to this list in
  /// MaterialApp. This list does not have to be used at all if a custom list
  /// of delegates is preferred or required.
  static const List<LocalizationsDelegate<dynamic>> localizationsDelegates =
      <LocalizationsDelegate<dynamic>>[
    delegate,
    GlobalMaterialLocalizations.delegate,
    GlobalCupertinoLocalizations.delegate,
    GlobalWidgetsLocalizations.delegate,
  ];

  /// A list of this localizations delegate's supported locales.
  static const List<Locale> supportedLocales = <Locale>[
    Locale('en'),
    Locale('es')
  ];

  /// No description provided for @appName.
  ///
  /// In es, this message translates to:
  /// **'Ruky'**
  String get appName;

  /// No description provided for @login.
  ///
  /// In es, this message translates to:
  /// **'Iniciar sesión'**
  String get login;

  /// No description provided for @phoneHint.
  ///
  /// In es, this message translates to:
  /// **'Número de celular'**
  String get phoneHint;

  /// No description provided for @phonePlaceholder.
  ///
  /// In es, this message translates to:
  /// **'09XXXXXXXX'**
  String get phonePlaceholder;

  /// No description provided for @sendOtp.
  ///
  /// In es, this message translates to:
  /// **'Enviar código'**
  String get sendOtp;

  /// No description provided for @otpTitle.
  ///
  /// In es, this message translates to:
  /// **'Verificar código'**
  String get otpTitle;

  /// No description provided for @otpSubtitle.
  ///
  /// In es, this message translates to:
  /// **'Ingresa el código enviado a {phone}'**
  String otpSubtitle(String phone);

  /// No description provided for @resendOtp.
  ///
  /// In es, this message translates to:
  /// **'Reenviar código'**
  String get resendOtp;

  /// No description provided for @resendOtpIn.
  ///
  /// In es, this message translates to:
  /// **'Reenviar en {seconds}s'**
  String resendOtpIn(int seconds);

  /// No description provided for @verify.
  ///
  /// In es, this message translates to:
  /// **'Verificar'**
  String get verify;

  /// No description provided for @completeProfile.
  ///
  /// In es, this message translates to:
  /// **'Completar perfil'**
  String get completeProfile;

  /// No description provided for @firstName.
  ///
  /// In es, this message translates to:
  /// **'Nombre'**
  String get firstName;

  /// No description provided for @lastName.
  ///
  /// In es, this message translates to:
  /// **'Apellido'**
  String get lastName;

  /// No description provided for @email.
  ///
  /// In es, this message translates to:
  /// **'Correo electrónico'**
  String get email;

  /// No description provided for @save.
  ///
  /// In es, this message translates to:
  /// **'Guardar'**
  String get save;

  /// No description provided for @next.
  ///
  /// In es, this message translates to:
  /// **'Siguiente'**
  String get next;

  /// No description provided for @back.
  ///
  /// In es, this message translates to:
  /// **'Atrás'**
  String get back;

  /// No description provided for @cancel.
  ///
  /// In es, this message translates to:
  /// **'Cancelar'**
  String get cancel;

  /// No description provided for @confirm.
  ///
  /// In es, this message translates to:
  /// **'Confirmar'**
  String get confirm;

  /// No description provided for @retry.
  ///
  /// In es, this message translates to:
  /// **'Reintentar'**
  String get retry;

  /// No description provided for @homeTitle.
  ///
  /// In es, this message translates to:
  /// **'Ruky'**
  String get homeTitle;

  /// No description provided for @searchRoutes.
  ///
  /// In es, this message translates to:
  /// **'Buscar rutas...'**
  String get searchRoutes;

  /// No description provided for @nearbyRoutes.
  ///
  /// In es, this message translates to:
  /// **'Rutas cercanas'**
  String get nearbyRoutes;

  /// No description provided for @noRoutesFound.
  ///
  /// In es, this message translates to:
  /// **'No se encontraron rutas'**
  String get noRoutesFound;

  /// No description provided for @routeDetail.
  ///
  /// In es, this message translates to:
  /// **'Detalle de ruta'**
  String get routeDetail;

  /// No description provided for @stops.
  ///
  /// In es, this message translates to:
  /// **'Paradas'**
  String get stops;

  /// No description provided for @schedule.
  ///
  /// In es, this message translates to:
  /// **'Horarios'**
  String get schedule;

  /// No description provided for @bookSeat.
  ///
  /// In es, this message translates to:
  /// **'Reservar asiento'**
  String get bookSeat;

  /// No description provided for @selectBoardingStop.
  ///
  /// In es, this message translates to:
  /// **'Selecciona parada de subida'**
  String get selectBoardingStop;

  /// No description provided for @selectAlightingStop.
  ///
  /// In es, this message translates to:
  /// **'Selecciona parada de bajada'**
  String get selectAlightingStop;

  /// No description provided for @selectSchedule.
  ///
  /// In es, this message translates to:
  /// **'Selecciona horario'**
  String get selectSchedule;

  /// No description provided for @confirmBooking.
  ///
  /// In es, this message translates to:
  /// **'Confirmar reserva'**
  String get confirmBooking;

  /// No description provided for @passengers.
  ///
  /// In es, this message translates to:
  /// **'Pasajeros'**
  String get passengers;

  /// No description provided for @pricePerSeat.
  ///
  /// In es, this message translates to:
  /// **'Precio por asiento'**
  String get pricePerSeat;

  /// No description provided for @total.
  ///
  /// In es, this message translates to:
  /// **'Total'**
  String get total;

  /// No description provided for @paymentMethod.
  ///
  /// In es, this message translates to:
  /// **'Método de pago'**
  String get paymentMethod;

  /// No description provided for @cash.
  ///
  /// In es, this message translates to:
  /// **'Efectivo'**
  String get cash;

  /// No description provided for @bookingConfirmed.
  ///
  /// In es, this message translates to:
  /// **'Reserva confirmada'**
  String get bookingConfirmed;

  /// No description provided for @bookingId.
  ///
  /// In es, this message translates to:
  /// **'ID de reserva: {id}'**
  String bookingId(String id);

  /// No description provided for @goToTracking.
  ///
  /// In es, this message translates to:
  /// **'Ir al seguimiento'**
  String get goToTracking;

  /// No description provided for @goHome.
  ///
  /// In es, this message translates to:
  /// **'Volver al inicio'**
  String get goHome;

  /// No description provided for @liveTracking.
  ///
  /// In es, this message translates to:
  /// **'Seguimiento en vivo'**
  String get liveTracking;

  /// No description provided for @driverOnTheWay.
  ///
  /// In es, this message translates to:
  /// **'El conductor viene en camino'**
  String get driverOnTheWay;

  /// No description provided for @driverArrived.
  ///
  /// In es, this message translates to:
  /// **'El conductor ha llegado'**
  String get driverArrived;

  /// No description provided for @tripStarted.
  ///
  /// In es, this message translates to:
  /// **'El viaje ha comenzado'**
  String get tripStarted;

  /// No description provided for @tripCompleted.
  ///
  /// In es, this message translates to:
  /// **'Viaje completado'**
  String get tripCompleted;

  /// No description provided for @estimatedArrival.
  ///
  /// In es, this message translates to:
  /// **'Llegada estimada: {time}'**
  String estimatedArrival(String time);

  /// No description provided for @sos.
  ///
  /// In es, this message translates to:
  /// **'SOS'**
  String get sos;

  /// No description provided for @sosConfirmation.
  ///
  /// In es, this message translates to:
  /// **'¿Estás seguro de que quieres activar SOS?'**
  String get sosConfirmation;

  /// No description provided for @sosSent.
  ///
  /// In es, this message translates to:
  /// **'Alerta SOS enviada. Nuestro equipo de operaciones fue notificado.'**
  String get sosSent;

  /// No description provided for @sosFailed.
  ///
  /// In es, this message translates to:
  /// **'No pudimos enviar la alerta SOS. Llama al ECU 911.'**
  String get sosFailed;

  /// No description provided for @callEmergency.
  ///
  /// In es, this message translates to:
  /// **'Llamar al 911'**
  String get callEmergency;

  /// No description provided for @tripHistory.
  ///
  /// In es, this message translates to:
  /// **'Historial de viajes'**
  String get tripHistory;

  /// No description provided for @noTrips.
  ///
  /// In es, this message translates to:
  /// **'No tienes viajes aún'**
  String get noTrips;

  /// No description provided for @profile.
  ///
  /// In es, this message translates to:
  /// **'Perfil'**
  String get profile;

  /// No description provided for @editProfile.
  ///
  /// In es, this message translates to:
  /// **'Editar perfil'**
  String get editProfile;

  /// No description provided for @notifications.
  ///
  /// In es, this message translates to:
  /// **'Notificaciones'**
  String get notifications;

  /// No description provided for @payments.
  ///
  /// In es, this message translates to:
  /// **'Pagos'**
  String get payments;

  /// No description provided for @settings.
  ///
  /// In es, this message translates to:
  /// **'Configuración'**
  String get settings;

  /// No description provided for @logout.
  ///
  /// In es, this message translates to:
  /// **'Cerrar sesión'**
  String get logout;

  /// No description provided for @logoutConfirmation.
  ///
  /// In es, this message translates to:
  /// **'¿Cerrar sesión?'**
  String get logoutConfirmation;

  /// No description provided for @onboardingTitle1.
  ///
  /// In es, this message translates to:
  /// **'Viaja seguro'**
  String get onboardingTitle1;

  /// No description provided for @onboardingDesc1.
  ///
  /// In es, this message translates to:
  /// **'Rutas verificadas y conductores certificados en Quito'**
  String get onboardingDesc1;

  /// No description provided for @onboardingTitle2.
  ///
  /// In es, this message translates to:
  /// **'Reserva fácil'**
  String get onboardingTitle2;

  /// No description provided for @onboardingDesc2.
  ///
  /// In es, this message translates to:
  /// **'Reserva tu asiento en segundos con solo unos toques'**
  String get onboardingDesc2;

  /// No description provided for @onboardingTitle3.
  ///
  /// In es, this message translates to:
  /// **'Seguimiento en vivo'**
  String get onboardingTitle3;

  /// No description provided for @onboardingDesc3.
  ///
  /// In es, this message translates to:
  /// **'Sigue tu viaje en tiempo real desde tu celular'**
  String get onboardingDesc3;

  /// No description provided for @getStarted.
  ///
  /// In es, this message translates to:
  /// **'Comenzar'**
  String get getStarted;

  /// No description provided for @skip.
  ///
  /// In es, this message translates to:
  /// **'Omitir'**
  String get skip;

  /// No description provided for @permissionsTitle.
  ///
  /// In es, this message translates to:
  /// **'Permisos necesarios'**
  String get permissionsTitle;

  /// No description provided for @locationPermission.
  ///
  /// In es, this message translates to:
  /// **'Ubicación'**
  String get locationPermission;

  /// No description provided for @locationPermissionDesc.
  ///
  /// In es, this message translates to:
  /// **'Para encontrar rutas cercanas a ti'**
  String get locationPermissionDesc;

  /// No description provided for @notificationPermission.
  ///
  /// In es, this message translates to:
  /// **'Notificaciones'**
  String get notificationPermission;

  /// No description provided for @notificationPermissionDesc.
  ///
  /// In es, this message translates to:
  /// **'Para avisarte sobre tu viaje'**
  String get notificationPermissionDesc;

  /// No description provided for @continueText.
  ///
  /// In es, this message translates to:
  /// **'Continuar'**
  String get continueText;

  /// No description provided for @connectionError.
  ///
  /// In es, this message translates to:
  /// **'Sin conexión a internet'**
  String get connectionError;

  /// No description provided for @serverError.
  ///
  /// In es, this message translates to:
  /// **'Error del servidor'**
  String get serverError;

  /// No description provided for @unknownError.
  ///
  /// In es, this message translates to:
  /// **'Error inesperado'**
  String get unknownError;

  /// No description provided for @rateLimitError.
  ///
  /// In es, this message translates to:
  /// **'Demasiados intentos. Intenta más tarde'**
  String get rateLimitError;

  /// No description provided for @invalidPhone.
  ///
  /// In es, this message translates to:
  /// **'Número de teléfono inválido'**
  String get invalidPhone;

  /// No description provided for @invalidOtp.
  ///
  /// In es, this message translates to:
  /// **'Código inválido'**
  String get invalidOtp;

  /// No description provided for @requiredField.
  ///
  /// In es, this message translates to:
  /// **'Campo requerido'**
  String get requiredField;
}

class _AppLocalizationsDelegate
    extends LocalizationsDelegate<AppLocalizations> {
  const _AppLocalizationsDelegate();

  @override
  Future<AppLocalizations> load(Locale locale) {
    return SynchronousFuture<AppLocalizations>(lookupAppLocalizations(locale));
  }

  @override
  bool isSupported(Locale locale) =>
      <String>['en', 'es'].contains(locale.languageCode);

  @override
  bool shouldReload(_AppLocalizationsDelegate old) => false;
}

AppLocalizations lookupAppLocalizations(Locale locale) {
  // Lookup logic when only language code is specified.
  switch (locale.languageCode) {
    case 'en':
      return AppLocalizationsEn();
    case 'es':
      return AppLocalizationsEs();
  }

  throw FlutterError(
      'AppLocalizations.delegate failed to load unsupported locale "$locale". This is likely '
      'an issue with the localizations generation tool. Please file an issue '
      'on GitHub with a reproducible sample app and the gen-l10n configuration '
      'that was used.');
}
