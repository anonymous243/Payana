import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/api_client.dart';
import '../../core/storage/token_storage.dart';

class AuthUser {
  final String id;
  final String fullName;
  final String? email;
  final String? phone;
  final String role;

  const AuthUser({
    required this.id,
    required this.fullName,
    this.email,
    this.phone,
    required this.role,
  });

  factory AuthUser.fromJson(Map<String, dynamic> json) {
    return AuthUser(
      id: (json['id'] ?? '').toString(),
      fullName: (json['full_name'] ?? 'Guest Traveler').toString(),
      email: json['email']?.toString(),
      phone: json['phone']?.toString(),
      role: (json['role'] ?? 'guest').toString(),
    );
  }
}

class AuthState {
  final AuthUser? user;
  final bool loading;
  final String? error;

  const AuthState({
    this.user,
    this.loading = false,
    this.error,
  });

  bool get isAuthenticated => user != null;

  AuthState copyWith({
    AuthUser? user,
    bool clearUser = false,
    bool? loading,
    String? error,
    bool clearError = false,
  }) {
    return AuthState(
      user: clearUser ? null : (user ?? this.user),
      loading: loading ?? this.loading,
      error: clearError ? null : (error ?? this.error),
    );
  }
}

/// Result of entering an email code.
enum OtpOutcome { signedIn, needsName, failed }

class AuthNotifier extends StateNotifier<AuthState> {
  final Dio _dio;
  final TokenStorage _storage;

  /// Set when the code was right but the email has no account yet (ask for the name).
  String? _signupToken;

  /// Set after an email-code sign-in: lets the user create a password (15 minutes).
  String? _passwordSetupToken;
  bool _hadPassword = true;

  /// True right after an email-code sign-in for an account without a password.
  bool get shouldOfferPasswordSetup => _passwordSetupToken != null && !_hadPassword;

  void _rememberPasswordSetup(Map<String, dynamic> data) {
    final t = data['passwordSetupToken']?.toString();
    _passwordSetupToken = (t != null && t.isNotEmpty) ? t : null;
    _hadPassword = data['hasPassword'] == true;
  }

  Future<void> _applySignedIn(Map<String, dynamic> data) async {
    final token = data['token']?.toString();
    if (token != null && token.isNotEmpty) {
      await _storage.saveToken(token);
    }
    _rememberPasswordSetup(data);
    state = AuthState(
      user: AuthUser.fromJson(data['user'] as Map<String, dynamic>),
    );
  }

  AuthNotifier(this._dio, this._storage) : super(const AuthState()) {
    restoreSession();
  }

  Future<void> restoreSession() async {
    final token = await _storage.getToken();
    if (token == null || token.isEmpty) return;

    state = state.copyWith(loading: true, clearError: true);
    try {
      final res = await _dio.get('/api/auth/me');
      final data = res.data as Map<String, dynamic>;
      if (data['authenticated'] == true && data['user'] != null) {
        state = AuthState(
          user: AuthUser.fromJson(data['user'] as Map<String, dynamic>),
        );
      } else {
        await _storage.clearToken();
        state = const AuthState();
      }
    } catch (_) {
      await _storage.clearToken();
      state = const AuthState();
    }
  }

  Future<bool> sendOtp({required String email, String role = 'guest'}) async {
    state = state.copyWith(loading: true, clearError: true);
    try {
      await _dio.post(
        '/api/auth/send-otp',
        data: {
          'identifier': email.trim(),
          'type': 'email',
          'role': role,
        },
      );
      state = state.copyWith(loading: false);
      return true;
    } on DioException catch (e) {
      final msg =
          (e.response?.data is Map ? e.response?.data['error'] : null) ??
              'Could not send OTP. Please try again.';
      state = state.copyWith(loading: false, error: msg.toString());
      return false;
    }
  }

  Future<OtpOutcome> verifyOtp({
    required String email,
    required String code,
    String? fullName,
    String role = 'guest',
  }) async {
    state = state.copyWith(loading: true, clearError: true);
    try {
      final res = await _dio.post(
        '/api/auth/verify-otp',
        data: {
          'identifier': email.trim(),
          'type': 'email',
          'code': code.trim(),
          if (fullName != null && fullName.trim().isNotEmpty)
            'name': fullName.trim(),
          'role': role,
        },
      );
      final data = res.data as Map<String, dynamic>;
      if (data['needsSignup'] == true && data['signupToken'] != null) {
        // Right code, but no account for this email yet: the name finishes sign-up.
        _signupToken = data['signupToken'].toString();
        if (fullName != null && fullName.trim().length >= 2) {
          return await completeSignup(fullName);
        }
        state = state.copyWith(loading: false);
        return OtpOutcome.needsName;
      }
      if (data['user'] != null) {
        await _applySignedIn(data);
        return OtpOutcome.signedIn;
      }
      state = state.copyWith(loading: false, error: 'Could not sign you in. Please try again.');
      return OtpOutcome.failed;
    } on DioException catch (e) {
      final msg =
          (e.response?.data is Map ? e.response?.data['error'] : null) ??
              'Invalid or expired OTP code.';
      state = state.copyWith(loading: false, error: msg.toString());
      return OtpOutcome.failed;
    }
  }

  /// Creates the account after a verified code for a new email (needs the person's name).
  Future<OtpOutcome> completeSignup(String fullName) async {
    final token = _signupToken;
    if (token == null) {
      state = state.copyWith(loading: false, error: 'Please request a new code.');
      return OtpOutcome.failed;
    }
    state = state.copyWith(loading: true, clearError: true);
    try {
      final res = await _dio.post(
        '/api/auth/complete-signup',
        data: {'signupToken': token, 'name': fullName.trim()},
      );
      final data = res.data as Map<String, dynamic>;
      _signupToken = null;
      if (data['user'] != null) {
        await _applySignedIn(data);
        return OtpOutcome.signedIn;
      }
      state = state.copyWith(loading: false, error: 'Could not finish signing up.');
      return OtpOutcome.failed;
    } on DioException catch (e) {
      final msg =
          (e.response?.data is Map ? e.response?.data['error'] : null) ??
              'Could not finish signing up. Please try again.';
      state = state.copyWith(loading: false, error: msg.toString());
      return OtpOutcome.failed;
    }
  }

  /// Saves a password using the token from the email-code sign-in. Returns an error or null.
  Future<String?> setPasswordAfterCode(String newPassword) async {
    final token = _passwordSetupToken;
    if (token == null) return 'Please sign in with an email code again.';
    try {
      await _dio.post(
        '/api/auth/password',
        data: {'newPassword': newPassword, 'setupToken': token},
      );
      _passwordSetupToken = null;
      _hadPassword = true;
      return null;
    } on DioException catch (e) {
      final msg = (e.response?.data is Map ? e.response?.data['error'] : null) ??
          'Could not save your password. Please try again.';
      return msg.toString();
    }
  }

  void skipPasswordSetup() {
    _passwordSetupToken = null;
  }

  /// Email + password sign-in (accounts that set a password on the website or app).
  Future<bool> loginWithPassword({
    required String email,
    required String password,
    String role = 'guest',
  }) async {
    state = state.copyWith(loading: true, clearError: true);
    try {
      final res = await _dio.post(
        '/api/auth/login-password',
        data: {'email': email.trim(), 'password': password, 'role': role},
      );
      final data = res.data as Map<String, dynamic>;
      if (data['user'] != null) {
        await _applySignedIn(data);
        _passwordSetupToken = null;
        return true;
      }
      state = state.copyWith(loading: false, error: 'Could not sign you in.');
      return false;
    } on DioException catch (e) {
      final msg =
          (e.response?.data is Map ? e.response?.data['error'] : null) ??
              'Incorrect email or password.';
      state = state.copyWith(loading: false, error: msg.toString());
      return false;
    }
  }

  Future<void> logout() async {
    try {
      await _dio.post('/api/auth/logout');
    } catch (_) {
      // Clear local session regardless of network outcome
    }
    await _storage.clearToken();
    state = const AuthState();
  }
}

final authProvider = StateNotifierProvider<AuthNotifier, AuthState>((ref) {
  return AuthNotifier(
    ref.watch(dioProvider),
    ref.watch(tokenStorageProvider),
  );
});
