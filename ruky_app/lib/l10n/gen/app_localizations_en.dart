// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for English (`en`).
class AppLocalizationsEn extends AppLocalizations {
  AppLocalizationsEn([String locale = 'en']) : super(locale);

  @override
  String get appName => 'Ruky';

  @override
  String get login => 'Log in';

  @override
  String get phoneHint => 'Phone number';

  @override
  String get phonePlaceholder => '09XXXXXXXX';

  @override
  String get sendOtp => 'Send code';

  @override
  String get otpTitle => 'Verify code';

  @override
  String otpSubtitle(String phone) {
    return 'Enter the code sent to $phone';
  }

  @override
  String get resendOtp => 'Resend code';

  @override
  String resendOtpIn(int seconds) {
    return 'Resend in ${seconds}s';
  }

  @override
  String get verify => 'Verify';

  @override
  String get completeProfile => 'Complete profile';

  @override
  String get firstName => 'First name';

  @override
  String get lastName => 'Last name';

  @override
  String get email => 'Email';

  @override
  String get save => 'Save';

  @override
  String get next => 'Next';

  @override
  String get back => 'Back';

  @override
  String get cancel => 'Cancel';

  @override
  String get confirm => 'Confirm';

  @override
  String get retry => 'Retry';

  @override
  String get homeTitle => 'Ruky';

  @override
  String get searchRoutes => 'Search routes...';

  @override
  String get nearbyRoutes => 'Nearby routes';

  @override
  String get noRoutesFound => 'No routes found';

  @override
  String get routeDetail => 'Route detail';

  @override
  String get stops => 'Stops';

  @override
  String get schedule => 'Schedules';

  @override
  String get bookSeat => 'Book seat';

  @override
  String get selectBoardingStop => 'Select boarding stop';

  @override
  String get selectAlightingStop => 'Select alighting stop';

  @override
  String get selectSchedule => 'Select schedule';

  @override
  String get confirmBooking => 'Confirm booking';

  @override
  String get passengers => 'Passengers';

  @override
  String get pricePerSeat => 'Price per seat';

  @override
  String get total => 'Total';

  @override
  String get paymentMethod => 'Payment method';

  @override
  String get cash => 'Cash';

  @override
  String get bookingConfirmed => 'Booking confirmed';

  @override
  String bookingId(String id) {
    return 'Booking ID: $id';
  }

  @override
  String get goToTracking => 'Go to tracking';

  @override
  String get goHome => 'Go home';

  @override
  String get liveTracking => 'Live tracking';

  @override
  String get driverOnTheWay => 'Driver is on the way';

  @override
  String get driverArrived => 'Driver has arrived';

  @override
  String get tripStarted => 'Trip started';

  @override
  String get tripCompleted => 'Trip completed';

  @override
  String estimatedArrival(String time) {
    return 'Estimated arrival: $time';
  }

  @override
  String get sos => 'SOS';

  @override
  String get sosConfirmation => 'Are you sure you want to trigger SOS?';

  @override
  String get sosSent =>
      'SOS alert sent. Our operations team has been notified.';

  @override
  String get sosFailed => 'We could not send the SOS alert. Call 911.';

  @override
  String get callEmergency => 'Call 911';

  @override
  String get tripHistory => 'Trip history';

  @override
  String get noTrips => 'No trips yet';

  @override
  String get profile => 'Profile';

  @override
  String get editProfile => 'Edit profile';

  @override
  String get notifications => 'Notifications';

  @override
  String get payments => 'Payments';

  @override
  String get settings => 'Settings';

  @override
  String get logout => 'Log out';

  @override
  String get logoutConfirmation => 'Log out?';

  @override
  String get onboardingTitle1 => 'Travel safely';

  @override
  String get onboardingDesc1 =>
      'Verified routes and certified drivers in Quito';

  @override
  String get onboardingTitle2 => 'Book easily';

  @override
  String get onboardingDesc2 =>
      'Book your seat in seconds with just a few taps';

  @override
  String get onboardingTitle3 => 'Live tracking';

  @override
  String get onboardingDesc3 => 'Follow your trip in real time from your phone';

  @override
  String get getStarted => 'Get started';

  @override
  String get skip => 'Skip';

  @override
  String get permissionsTitle => 'Required permissions';

  @override
  String get locationPermission => 'Location';

  @override
  String get locationPermissionDesc => 'To find routes near you';

  @override
  String get notificationPermission => 'Notifications';

  @override
  String get notificationPermissionDesc => 'To notify you about your trip';

  @override
  String get continueText => 'Continue';

  @override
  String get connectionError => 'No internet connection';

  @override
  String get serverError => 'Server error';

  @override
  String get unknownError => 'Unexpected error';

  @override
  String get rateLimitError => 'Too many attempts. Try again later';

  @override
  String get invalidPhone => 'Invalid phone number';

  @override
  String get invalidOtp => 'Invalid code';

  @override
  String get requiredField => 'Required field';
}
