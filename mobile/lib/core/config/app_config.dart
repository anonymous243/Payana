import 'package:flutter/foundation.dart';

/// Environment configuration for Payana Mobile App.
/// Override at build time using:
/// `flutter run --dart-define=API_BASE_URL=https://payana.in`
class AppConfig {
  static const String _definedBaseUrl = String.fromEnvironment('API_BASE_URL');

  static String get apiBaseUrl {
    if (_definedBaseUrl.isNotEmpty) {
      return _definedBaseUrl.replaceAll(RegExp(r'/$'), '');
    }
    if (kReleaseMode) {
      return 'https://payana.in';
    }
    // Android emulator loopback to host machine's Next.js dev server
    return defaultTargetPlatform == TargetPlatform.android
        ? 'http://10.0.2.2:3000'
        : 'http://localhost:3000';
  }
}
