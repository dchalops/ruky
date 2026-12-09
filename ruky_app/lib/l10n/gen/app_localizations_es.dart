// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for Spanish Castilian (`es`).
class AppLocalizationsEs extends AppLocalizations {
  AppLocalizationsEs([String locale = 'es']) : super(locale);

  @override
  String get appName => 'Ruky';

  @override
  String get login => 'Iniciar sesión';

  @override
  String get phoneHint => 'Número de celular';

  @override
  String get phonePlaceholder => '09XXXXXXXX';

  @override
  String get sendOtp => 'Enviar código';

  @override
  String get otpTitle => 'Verificar código';

  @override
  String otpSubtitle(String phone) {
    return 'Ingresa el código enviado a $phone';
  }

  @override
  String get resendOtp => 'Reenviar código';

  @override
  String resendOtpIn(int seconds) {
    return 'Reenviar en ${seconds}s';
  }

  @override
  String get verify => 'Verificar';

  @override
  String get completeProfile => 'Completar perfil';

  @override
  String get firstName => 'Nombre';

  @override
  String get lastName => 'Apellido';

  @override
  String get email => 'Correo electrónico';

  @override
  String get save => 'Guardar';

  @override
  String get next => 'Siguiente';

  @override
  String get back => 'Atrás';

  @override
  String get cancel => 'Cancelar';

  @override
  String get confirm => 'Confirmar';

  @override
  String get retry => 'Reintentar';

  @override
  String get homeTitle => 'Ruky';

  @override
  String get searchRoutes => 'Buscar rutas...';

  @override
  String get nearbyRoutes => 'Rutas cercanas';

  @override
  String get noRoutesFound => 'No se encontraron rutas';

  @override
  String get routeDetail => 'Detalle de ruta';

  @override
  String get stops => 'Paradas';

  @override
  String get schedule => 'Horarios';

  @override
  String get bookSeat => 'Reservar asiento';

  @override
  String get selectBoardingStop => 'Selecciona parada de subida';

  @override
  String get selectAlightingStop => 'Selecciona parada de bajada';

  @override
  String get selectSchedule => 'Selecciona horario';

  @override
  String get confirmBooking => 'Confirmar reserva';

  @override
  String get passengers => 'Pasajeros';

  @override
  String get pricePerSeat => 'Precio por asiento';

  @override
  String get total => 'Total';

  @override
  String get paymentMethod => 'Método de pago';

  @override
  String get cash => 'Efectivo';

  @override
  String get bookingConfirmed => 'Reserva confirmada';

  @override
  String bookingId(String id) {
    return 'ID de reserva: $id';
  }

  @override
  String get goToTracking => 'Ir al seguimiento';

  @override
  String get goHome => 'Volver al inicio';

  @override
  String get liveTracking => 'Seguimiento en vivo';

  @override
  String get driverOnTheWay => 'El conductor viene en camino';

  @override
  String get driverArrived => 'El conductor ha llegado';

  @override
  String get tripStarted => 'El viaje ha comenzado';

  @override
  String get tripCompleted => 'Viaje completado';

  @override
  String estimatedArrival(String time) {
    return 'Llegada estimada: $time';
  }

  @override
  String get sos => 'SOS';

  @override
  String get sosConfirmation => '¿Estás seguro de que quieres activar SOS?';

  @override
  String get sosSent =>
      'Alerta SOS enviada. Nuestro equipo de operaciones fue notificado.';

  @override
  String get sosFailed => 'No pudimos enviar la alerta SOS. Llama al ECU 911.';

  @override
  String get callEmergency => 'Llamar al 911';

  @override
  String get tripHistory => 'Historial de viajes';

  @override
  String get noTrips => 'No tienes viajes aún';

  @override
  String get profile => 'Perfil';

  @override
  String get editProfile => 'Editar perfil';

  @override
  String get notifications => 'Notificaciones';

  @override
  String get payments => 'Pagos';

  @override
  String get settings => 'Configuración';

  @override
  String get logout => 'Cerrar sesión';

  @override
  String get logoutConfirmation => '¿Cerrar sesión?';

  @override
  String get onboardingTitle1 => 'Viaja seguro';

  @override
  String get onboardingDesc1 =>
      'Rutas verificadas y conductores certificados en Quito';

  @override
  String get onboardingTitle2 => 'Reserva fácil';

  @override
  String get onboardingDesc2 =>
      'Reserva tu asiento en segundos con solo unos toques';

  @override
  String get onboardingTitle3 => 'Seguimiento en vivo';

  @override
  String get onboardingDesc3 =>
      'Sigue tu viaje en tiempo real desde tu celular';

  @override
  String get getStarted => 'Comenzar';

  @override
  String get skip => 'Omitir';

  @override
  String get permissionsTitle => 'Permisos necesarios';

  @override
  String get locationPermission => 'Ubicación';

  @override
  String get locationPermissionDesc => 'Para encontrar rutas cercanas a ti';

  @override
  String get notificationPermission => 'Notificaciones';

  @override
  String get notificationPermissionDesc => 'Para avisarte sobre tu viaje';

  @override
  String get continueText => 'Continuar';

  @override
  String get connectionError => 'Sin conexión a internet';

  @override
  String get serverError => 'Error del servidor';

  @override
  String get unknownError => 'Error inesperado';

  @override
  String get rateLimitError => 'Demasiados intentos. Intenta más tarde';

  @override
  String get invalidPhone => 'Número de teléfono inválido';

  @override
  String get invalidOtp => 'Código inválido';

  @override
  String get requiredField => 'Campo requerido';
}
