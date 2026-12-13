import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/theme/app_theme.dart';
import 'auth_provider.dart';

enum AuthMode { signIn, signUp }

class LoginScreen extends ConsumerStatefulWidget {
  final AuthMode initialMode;
  const LoginScreen({super.key, this.initialMode = AuthMode.signIn});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  late AuthMode _mode;
  String _selectedRole = 'guest';
  bool _otpSent = false;
  int _resendSeconds = 0;
  Timer? _resendTimer;
  String? _inlineError;

  final _emailController = TextEditingController();
  final _nameController = TextEditingController();
  final _passwordController = TextEditingController();
  // Sign in with email + password by default; the email code is the fallback.
  bool _usePassword = true;
  bool _obscurePassword = true;
  // Right code, but no account for this email: ask for the name to finish sign-up.
  bool _needsName = false;
  final List<TextEditingController> _otpControllers =
      List.generate(6, (_) => TextEditingController());
  final List<FocusNode> _otpFocusNodes = List.generate(6, (_) => FocusNode());

  @override
  void initState() {
    super.initState();
    _mode = widget.initialMode;
    for (final node in _otpFocusNodes) {
      node.addListener(() {
        if (mounted) setState(() {});
      });
    }
  }

  @override
  void dispose() {
    _resendTimer?.cancel();
    _emailController.dispose();
    _nameController.dispose();
    _passwordController.dispose();
    for (final c in _otpControllers) {
      c.dispose();
    }
    for (final f in _otpFocusNodes) {
      f.dispose();
    }
    super.dispose();
  }

  String get _otpCode => _otpControllers.map((c) => c.text).join();

  bool get _isValidEmail {
    final email = _emailController.text.trim();
    return RegExp(r'^[^@\s]+@[^@\s]+\.[^@\s]+$').hasMatch(email);
  }

  void _startResendCooldown() {
    _resendTimer?.cancel();
    setState(() => _resendSeconds = 30);
    _resendTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (!mounted) {
        timer.cancel();
        return;
      }
      if (_resendSeconds <= 1) {
        timer.cancel();
        setState(() => _resendSeconds = 0);
      } else {
        setState(() => _resendSeconds--);
      }
    });
  }

  Future<void> _handleSendOtp() async {
    FocusScope.of(context).unfocus();
    setState(() => _inlineError = null);

    if (_mode == AuthMode.signUp && _nameController.text.trim().length < 2) {
      setState(() => _inlineError = 'Please enter your full name (min 2 chars).');
      return;
    }
    if (!_isValidEmail) {
      setState(() => _inlineError = 'Please enter a valid email address.');
      return;
    }

    final email = _emailController.text.trim();
    final ok = await ref
        .read(authProvider.notifier)
        .sendOtp(email: email, role: _selectedRole);
    if (ok && mounted) {
      setState(() => _otpSent = true);
      _startResendCooldown();
      Future.delayed(const Duration(milliseconds: 160), () {
        if (mounted) _otpFocusNodes.first.requestFocus();
      });
    }
  }

  Future<void> _handleVerifyOtp() async {
    FocusScope.of(context).unfocus();
    setState(() => _inlineError = null);
    final code = _otpCode;
    if (code.length < 6) {
      setState(
          () => _inlineError = 'Enter all 6 digits from your verification email.');
      return;
    }

    final outcome = await ref.read(authProvider.notifier).verifyOtp(
          email: _emailController.text.trim(),
          code: code,
          fullName: _mode == AuthMode.signUp ? _nameController.text.trim() : null,
          role: _selectedRole,
        );
    if (!mounted) return;
    if (outcome == OtpOutcome.needsName) {
      setState(() => _needsName = true);
    } else if (outcome == OtpOutcome.signedIn) {
      await _afterSignedIn();
    }
  }

  Future<void> _handleFinishSignup() async {
    FocusScope.of(context).unfocus();
    final name = _nameController.text.trim();
    if (name.length < 2) {
      setState(() => _inlineError = 'Please enter your full name (min 2 chars).');
      return;
    }
    setState(() => _inlineError = null);
    final outcome = await ref.read(authProvider.notifier).completeSignup(name);
    if (outcome == OtpOutcome.signedIn && mounted) {
      await _afterSignedIn();
    }
  }

  /// After an email-code sign-in: offer to create a password (skippable), then close.
  Future<void> _afterSignedIn() async {
    final notifier = ref.read(authProvider.notifier);
    if (notifier.shouldOfferPasswordSetup) {
      await showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.white,
        shape: const RoundedRectangleBorder(
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
        builder: (_) => _CreatePasswordSheet(
          email: _emailController.text.trim(),
          onSave: notifier.setPasswordAfterCode,
        ),
      );
      notifier.skipPasswordSetup();
    }
    if (mounted) Navigator.of(context).pop(true);
  }

  Future<void> _handlePasswordLogin() async {
    FocusScope.of(context).unfocus();
    setState(() => _inlineError = null);
    if (!_isValidEmail) {
      setState(() => _inlineError = 'Please enter a valid email address.');
      return;
    }
    if (_passwordController.text.isEmpty) {
      setState(() => _inlineError = 'Please enter your password.');
      return;
    }
    final ok = await ref.read(authProvider.notifier).loginWithPassword(
          email: _emailController.text.trim(),
          password: _passwordController.text,
          role: _selectedRole,
        );
    if (ok && mounted) {
      // Lets Android offer to save the email + password (Google Password Manager).
      TextInput.finishAutofillContext();
      _passwordController.clear();
      Navigator.of(context).pop(true);
    }
  }

  void _handleOtpInput(int idx, String val) {
    final digits = val.replaceAll(RegExp(r'\D'), '');
    // Handle full 6-digit paste
    if (digits.length > 1) {
      for (var i = 0; i < 6; i++) {
        _otpControllers[i].text = i < digits.length ? digits[i] : '';
      }
      final nextIdx = digits.length >= 6 ? 5 : digits.length;
      _otpFocusNodes[nextIdx].requestFocus();
      setState(() {});
      if (digits.length >= 6 && !ref.read(authProvider).loading) {
        _handleVerifyOtp();
      }
      return;
    }

    if (digits.isNotEmpty && idx < 5) {
      _otpFocusNodes[idx + 1].requestFocus();
    } else if (digits.isEmpty && idx > 0) {
      _otpFocusNodes[idx - 1].requestFocus();
    }
    setState(() {});
    if (_otpCode.length == 6 && !ref.read(authProvider).loading) {
      _handleVerifyOtp();
    }
  }

  void _switchMode(AuthMode mode) {
    if (_otpSent) return;
    setState(() {
      _mode = mode;
      _inlineError = null;
      if (mode == AuthMode.signIn) {
        _selectedRole = 'guest';
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final displayError = _inlineError ?? auth.error;

    return Scaffold(
      backgroundColor: PayanaColors.ivory,
      body: CustomScrollView(
        slivers: [
          SliverToBoxAdapter(
            child: _HeritageHeroHeader(
              mode: _mode,
              otpSent: _otpSent,
              onBack: () => Navigator.of(context).maybePop(),
            ),
          ),
          SliverToBoxAdapter(
            child: Transform.translate(
              offset: const Offset(0, -14),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 18),
                child: Container(
                  padding: const EdgeInsets.all(20),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(26),
                    border: Border.all(color: PayanaColors.border),
                    boxShadow: [
                      BoxShadow(
                        color: PayanaColors.forest.withValues(alpha: 0.07),
                        blurRadius: 28,
                        offset: const Offset(0, 12),
                      ),
                    ],
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      // Mode Switcher (Sign In / Create Account)
                      Container(
                        padding: const EdgeInsets.all(4),
                        decoration: BoxDecoration(
                          color: PayanaColors.mintSoft,
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: Row(
                          children: [
                            Expanded(
                              child: _ModeTab(
                                label: 'Sign In',
                                active: _mode == AuthMode.signIn,
                                disabled: _otpSent,
                                onTap: () => _switchMode(AuthMode.signIn),
                              ),
                            ),
                            Expanded(
                              child: _ModeTab(
                                label: 'Create Account',
                                active: _mode == AuthMode.signUp,
                                disabled: _otpSent,
                                onTap: () => _switchMode(AuthMode.signUp),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 18),

                      if (displayError != null) ...[
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: Colors.red.shade50,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: Colors.red.shade200),
                          ),
                          child: Row(
                            children: [
                              Icon(Icons.error_outline,
                                  size: 18, color: Colors.red.shade700),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  displayError,
                                  style: TextStyle(
                                    color: Colors.red.shade800,
                                    fontSize: 12.5,
                                    fontWeight: FontWeight.w500,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 14),
                      ],

                      AnimatedSwitcher(
                        duration: const Duration(milliseconds: 220),
                        child: !_otpSent
                            ? AutofillGroup(child: _buildCredentialsForm(auth))
                            : _needsName
                                ? _buildFinishSignupForm(auth)
                                : _buildOtpForm(auth),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
          SliverToBoxAdapter(
            child: SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(18, 0, 18, 28),
                child: Column(
                children: [
                  const Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      _TrustBadge(
                        icon: Icons.verified_user_outlined,
                        label: '24h Escrow',
                      ),
                      SizedBox(width: 8),
                      _TrustBadge(
                        icon: Icons.receipt_long_outlined,
                        label: 'GST Invoices',
                      ),
                      SizedBox(width: 8),
                      _TrustBadge(
                        icon: Icons.lock_outline_rounded,
                        label: 'DPDP Safe',
                      ),
                    ],
                  ),
                  const SizedBox(height: 14),
                  TextButton(
                    onPressed: () => Navigator.of(context).maybePop(),
                    child: const Text(
                      'Browse stays without signing in',
                      style: TextStyle(
                        color: PayanaColors.textMuted,
                        fontSize: 12.5,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
              ),
            ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildCredentialsForm(AuthState auth) {
    return Column(
      key: ValueKey('form_${_mode.name}'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_mode == AuthMode.signUp) ...[
          const Text(
            'I want to join as',
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.w700,
              color: PayanaColors.textMuted,
            ),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: _RoleChoiceCard(
                  title: 'Traveler',
                  subtitle: 'Book verified stays',
                  icon: Icons.luggage_rounded,
                  selected: _selectedRole == 'guest',
                  onTap: () => setState(() => _selectedRole = 'guest'),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: _RoleChoiceCard(
                  title: 'Homestay Host',
                  subtitle: 'List your estate',
                  icon: Icons.villa_rounded,
                  selected: _selectedRole == 'host',
                  onTap: () => setState(() => _selectedRole = 'host'),
                ),
              ),
            ],
          ),
          const SizedBox(height: 16),
          const Text(
            'Full Legal Name',
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w700,
              color: PayanaColors.textPrimary,
            ),
          ),
          const SizedBox(height: 6),
          TextField(
            controller: _nameController,
            textCapitalization: TextCapitalization.words,
            onChanged: (_) => setState(() => _inlineError = null),
            decoration: const InputDecoration(
              hintText: 'e.g. Ananya Rao',
              prefixIcon: Icon(Icons.person_outline_rounded),
            ),
          ),
          const SizedBox(height: 16),
        ],
        const Text(
          'Email Address',
          style: TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w700,
            color: PayanaColors.textPrimary,
          ),
        ),
        const SizedBox(height: 6),
        TextField(
          controller: _emailController,
          keyboardType: TextInputType.emailAddress,
          autofillHints: const [AutofillHints.username, AutofillHints.email],
          onChanged: (_) => setState(() => _inlineError = null),
          decoration: InputDecoration(
            hintText: 'name@example.com',
            prefixIcon: const Icon(Icons.alternate_email_rounded),
            suffixIcon: _isValidEmail
                ? const Icon(
                    Icons.check_circle_rounded,
                    color: PayanaColors.success,
                    size: 20,
                  )
                : null,
          ),
        ),
        if (_mode == AuthMode.signIn && _usePassword) ...[
          const SizedBox(height: 16),
          const Text(
            'Password',
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w700,
              color: PayanaColors.textPrimary,
            ),
          ),
          const SizedBox(height: 6),
          TextField(
            controller: _passwordController,
            obscureText: _obscurePassword,
            autofillHints: const [AutofillHints.password],
            keyboardType: TextInputType.visiblePassword,
            onChanged: (_) => setState(() => _inlineError = null),
            onSubmitted: (_) => _handlePasswordLogin(),
            decoration: InputDecoration(
              hintText: 'Your password',
              prefixIcon: const Icon(Icons.lock_outline_rounded),
              suffixIcon: IconButton(
                icon: Icon(_obscurePassword
                    ? Icons.visibility_outlined
                    : Icons.visibility_off_outlined),
                onPressed: () =>
                    setState(() => _obscurePassword = !_obscurePassword),
              ),
            ),
          ),
          const SizedBox(height: 22),
          ElevatedButton(
            onPressed: auth.loading ? null : _handlePasswordLogin,
            child: auth.loading
                ? const SizedBox(
                    height: 20,
                    width: 20,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : const Text('Sign In'),
          ),
          const SizedBox(height: 8),
          TextButton(
            onPressed: auth.loading
                ? null
                : () => setState(() {
                      _usePassword = false;
                      _inlineError = null;
                    }),
            child: const Text('Forgot password or no password? Email me a code'),
          ),
        ] else ...[
        const SizedBox(height: 22),
        ElevatedButton(
          onPressed: auth.loading ? null : _handleSendOtp,
          child: auth.loading
              ? const SizedBox(
                  height: 20,
                  width: 20,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: Colors.white,
                  ),
                )
              : Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      _mode == AuthMode.signUp
                          ? 'Continue & Verify Email'
                          : 'Send One-Time Code',
                    ),
                    const SizedBox(width: 8),
                    const Icon(Icons.arrow_forward_rounded, size: 18),
                  ],
                ),
        ),
        if (_mode == AuthMode.signIn) ...[
          const SizedBox(height: 8),
          TextButton(
            onPressed: auth.loading
                ? null
                : () => setState(() {
                      _usePassword = true;
                      _inlineError = null;
                    }),
            child: const Text('Sign in with password instead'),
          ),
        ],
        ],
      ],
    );
  }

  Widget _buildFinishSignupForm(AuthState auth) {
    return Column(
      key: const ValueKey('finish_signup'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Text(
          'Finish signing up',
          style: TextStyle(
            fontSize: 18,
            fontWeight: FontWeight.w800,
            color: PayanaColors.textPrimary,
          ),
        ),
        const SizedBox(height: 6),
        Text(
          'We couldn\'t find an account for ${_emailController.text.trim()}. Add your name to create one.',
          style: const TextStyle(fontSize: 12.5, color: PayanaColors.textMuted),
        ),
        const SizedBox(height: 16),
        TextField(
          controller: _nameController,
          textCapitalization: TextCapitalization.words,
          autofillHints: const [AutofillHints.name],
          onChanged: (_) => setState(() => _inlineError = null),
          onSubmitted: (_) => _handleFinishSignup(),
          decoration: const InputDecoration(
            hintText: 'Your full name, e.g. Ananya Rao',
            prefixIcon: Icon(Icons.person_outline_rounded),
          ),
        ),
        const SizedBox(height: 20),
        ElevatedButton(
          onPressed: auth.loading ? null : _handleFinishSignup,
          child: auth.loading
              ? const SizedBox(
                  height: 20,
                  width: 20,
                  child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                )
              : const Text('Create account & sign in'),
        ),
      ],
    );
  }

  Widget _buildOtpForm(AuthState auth) {
    return Column(
      key: const ValueKey('otp_form'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: PayanaColors.mintSoft,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: PayanaColors.border),
          ),
          child: Row(
            children: [
              const Icon(Icons.mark_email_read_outlined,
                  color: PayanaColors.forest),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      '6-Digit Code Sent',
                      style: TextStyle(
                        fontSize: 12,
                        fontWeight: FontWeight.w800,
                        color: PayanaColors.forest,
                      ),
                    ),
                    Text(
                      _emailController.text.trim(),
                      style: const TextStyle(
                        fontSize: 12.5,
                        color: PayanaColors.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 20),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: List.generate(6, (idx) {
            final focused = _otpFocusNodes[idx].hasFocus;
            final filled = _otpControllers[idx].text.isNotEmpty;
            return AnimatedContainer(
              duration: const Duration(milliseconds: 140),
              width: 45,
              height: 56,
              decoration: BoxDecoration(
                color: filled ? PayanaColors.mintSoft : PayanaColors.ivory,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(
                  color: focused
                      ? PayanaColors.forest
                      : (filled
                          ? PayanaColors.forest.withValues(alpha: 0.5)
                          : PayanaColors.border),
                  width: focused ? 2 : 1.2,
                ),
              ),
              child: Center(
                child: TextField(
                  controller: _otpControllers[idx],
                  focusNode: _otpFocusNodes[idx],
                  textAlign: TextAlign.center,
                  keyboardType: TextInputType.number,
                  inputFormatters: [
                    FilteringTextInputFormatter.digitsOnly,
                  ],
                  style: const TextStyle(
                    fontSize: 21,
                    fontWeight: FontWeight.w800,
                    color: PayanaColors.forest,
                  ),
                  decoration: const InputDecoration(
                    border: InputBorder.none,
                    enabledBorder: InputBorder.none,
                    focusedBorder: InputBorder.none,
                    filled: false,
                    contentPadding: EdgeInsets.zero,
                  ),
                  onChanged: (val) => _handleOtpInput(idx, val),
                ),
              ),
            );
          }),
        ),
        const SizedBox(height: 22),
        ElevatedButton(
          onPressed: auth.loading ? null : _handleVerifyOtp,
          child: auth.loading
              ? const SizedBox(
                  height: 20,
                  width: 20,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: Colors.white,
                  ),
                )
              : Text(
                  _mode == AuthMode.signUp
                      ? 'Complete Sign Up'
                      : 'Verify & Sign In',
                ),
        ),
        const SizedBox(height: 12),
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            TextButton(
              onPressed: auth.loading
                  ? null
                  : () {
                      for (final c in _otpControllers) {
                        c.clear();
                      }
                      setState(() {
                        _otpSent = false;
                        _needsName = false;
                        _inlineError = null;
                      });
                    },
              child: const Text('Change Email'),
            ),
            TextButton(
              onPressed: (_resendSeconds > 0 || auth.loading)
                  ? null
                  : _handleSendOtp,
              child: Text(
                _resendSeconds > 0
                    ? 'Resend in ${_resendSeconds}s'
                    : 'Resend Code',
              ),
            ),
          ],
        ),
      ],
    );
  }
}

class _HeritageHeroHeader extends StatelessWidget {
  final AuthMode mode;
  final bool otpSent;
  final VoidCallback onBack;

  const _HeritageHeroHeader({
    required this.mode,
    required this.otpSent,
    required this.onBack,
  });

  @override
  Widget build(BuildContext context) {
    final topPad = MediaQuery.of(context).padding.top;
    return IntrinsicHeight(
      child: Stack(
        fit: StackFit.expand,
        children: [
          ClipPath(
            clipper: _HeroWaveClipper(),
            child: Stack(
              fit: StackFit.expand,
              children: [
                Container(color: PayanaColors.forest),
                CustomPaint(painter: _ContourLinesPainter()),
              ],
            ),
          ),
          CustomPaint(painter: _HeroWaveGoldBorderPainter()),
          Padding(
            padding: EdgeInsets.fromLTRB(20, topPad + 12, 20, 56),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    IconButton(
                      onPressed: onBack,
                      style: IconButton.styleFrom(
                        backgroundColor: Colors.white.withValues(alpha: 0.12),
                        foregroundColor: Colors.white,
                      ),
                      icon: const Icon(Icons.arrow_back_rounded),
                    ),
                    Container(
                      padding: const EdgeInsets.all(2.5),
                      decoration: BoxDecoration(
                        shape: BoxShape.circle,
                        border: Border.all(
                          color: PayanaColors.gold.withValues(alpha: 0.85),
                          width: 2,
                        ),
                        boxShadow: [
                          BoxShadow(
                            color: Colors.black.withValues(alpha: 0.25),
                            blurRadius: 12,
                            offset: const Offset(0, 4),
                          ),
                        ],
                      ),
                      child: ClipOval(
                        child: Container(
                          width: 52,
                          height: 52,
                          color: const Color(0xFF074224),
                          child: Transform.scale(
                            scale: 1.18,
                            child: Image.asset(
                              'assets/images/payana_logo.png',
                              fit: BoxFit.cover,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 22),
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: PayanaColors.gold.withValues(alpha: 0.2),
                    borderRadius: BorderRadius.circular(20),
                    border: Border.all(
                      color: PayanaColors.gold.withValues(alpha: 0.45),
                    ),
                  ),
                  child: const Text(
                    'PAYANA · INDIA HOMESTAYS',
                    style: TextStyle(
                      color: PayanaColors.gold,
                      fontSize: 10.5,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 1.1,
                    ),
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  otpSent
                      ? 'Check your inbox'
                      : (mode == AuthMode.signUp
                          ? 'Begin your journey'
                          : 'Welcome back'),
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 28,
                    fontWeight: FontWeight.w800,
                    letterSpacing: -0.5,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  otpSent
                      ? 'Paste or type the 6-digit code to sign in instantly.'
                      : 'Handpicked heritage estates across Coorg, Hampi & Kerala.',
                  style: const TextStyle(
                    color: Colors.white70,
                    fontSize: 13.5,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

Path _buildHeroWavePath(Size size) {
  final path = Path();
  path.lineTo(0, size.height - 34);
  path.cubicTo(
    size.width * 0.28,
    size.height + 6,
    size.width * 0.68,
    size.height - 52,
    size.width,
    size.height - 16,
  );
  path.lineTo(size.width, 0);
  path.close();
  return path;
}

class _HeroWaveClipper extends CustomClipper<Path> {
  @override
  Path getClip(Size size) => _buildHeroWavePath(size);

  @override
  bool shouldReclip(covariant CustomClipper<Path> oldClipper) => false;
}

class _HeroWaveGoldBorderPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final waveStroke = Path();
    waveStroke.moveTo(0, size.height - 34);
    waveStroke.cubicTo(
      size.width * 0.28,
      size.height + 6,
      size.width * 0.68,
      size.height - 52,
      size.width,
      size.height - 16,
    );

    final paint = Paint()
      ..color = PayanaColors.gold.withValues(alpha: 0.75)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.0
      ..strokeCap = StrokeCap.round;

    canvas.drawPath(waveStroke, paint);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class _ContourLinesPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = Colors.white.withValues(alpha: 0.06)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.3;

    for (var i = 0; i < 6; i++) {
      final path = Path();
      final yOffset = size.height * (0.28 + i * 0.12);
      path.moveTo(0, yOffset);
      path.quadraticBezierTo(
        size.width * 0.35,
        yOffset - 36 + (i * 5),
        size.width * 0.7,
        yOffset + 12,
      );
      path.quadraticBezierTo(
        size.width * 0.88,
        yOffset + 32,
        size.width,
        yOffset - 10,
      );
      canvas.drawPath(path, paint);
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class _ModeTab extends StatelessWidget {
  final String label;
  final bool active;
  final bool disabled;
  final VoidCallback onTap;

  const _ModeTab({
    required this.label,
    required this.active,
    required this.disabled,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      onTap: disabled ? null : onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 180),
        padding: const EdgeInsets.symmetric(vertical: 10),
        decoration: BoxDecoration(
          color: active ? PayanaColors.forest : Colors.transparent,
          borderRadius: BorderRadius.circular(11),
        ),
        child: Text(
          label,
          textAlign: TextAlign.center,
          style: TextStyle(
            fontSize: 13.5,
            fontWeight: FontWeight.w700,
            color: active ? Colors.white : PayanaColors.textMuted,
          ),
        ),
      ),
    );
  }
}

class _RoleChoiceCard extends StatelessWidget {
  final String title;
  final String subtitle;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  const _RoleChoiceCard({
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: selected ? PayanaColors.mintSoft : Colors.white,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(
            color: selected ? PayanaColors.forest : PayanaColors.border,
            width: selected ? 1.5 : 1,
          ),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon(
              icon,
              size: 20,
              color: selected ? PayanaColors.forest : PayanaColors.textMuted,
            ),
            const SizedBox(height: 6),
            Text(
              title,
              style: TextStyle(
                fontSize: 13,
                fontWeight: FontWeight.w700,
                color: selected ? PayanaColors.forest : PayanaColors.textPrimary,
              ),
            ),
            Text(
              subtitle,
              style: const TextStyle(
                fontSize: 11,
                color: PayanaColors.textMuted,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _TrustBadge extends StatelessWidget {
  final IconData icon;
  final String label;

  const _TrustBadge({
    required this.icon,
    required this.label,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: PayanaColors.border),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: PayanaColors.forest),
          const SizedBox(width: 5),
          Text(
            label,
            style: const TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w700,
              color: PayanaColors.forest,
            ),
          ),
        ],
      ),
    );
  }
}

/// "Create a password" sheet shown after an email-code sign-in (skippable).
class _CreatePasswordSheet extends StatefulWidget {
  final String email;
  final Future<String?> Function(String password) onSave;
  const _CreatePasswordSheet({required this.email, required this.onSave});

  @override
  State<_CreatePasswordSheet> createState() => _CreatePasswordSheetState();
}

class _CreatePasswordSheetState extends State<_CreatePasswordSheet> {
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _obscure = true;
  bool _saving = false;
  String? _error;

  @override
  void dispose() {
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_password.text.length < 10) {
      setState(() => _error = 'Use at least 10 characters.');
      return;
    }
    if (_password.text != _confirm.text) {
      setState(() => _error = "The two passwords don't match.");
      return;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    final err = await widget.onSave(_password.text);
    if (!mounted) return;
    if (err != null) {
      setState(() {
        _saving = false;
        _error = err;
      });
      return;
    }
    TextInput.finishAutofillContext();
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(
          20, 20, 20, 20 + MediaQuery.of(context).viewInsets.bottom),
      child: SafeArea(
        top: false,
        child: AutofillGroup(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text(
                'Create a password',
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w800,
                  color: PayanaColors.textPrimary,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                'Next time, sign in to ${widget.email} with your password. Your phone can save it for you.',
                style: const TextStyle(fontSize: 12.5, color: PayanaColors.textMuted),
              ),
              if (_error != null) ...[
                const SizedBox(height: 12),
                Text(_error!, style: TextStyle(color: Colors.red.shade700, fontSize: 12.5)),
              ],
              const SizedBox(height: 14),
              TextField(
                controller: _password,
                obscureText: _obscure,
                autofillHints: const [AutofillHints.newPassword],
                decoration: InputDecoration(
                  hintText: 'At least 10 characters',
                  prefixIcon: const Icon(Icons.lock_outline_rounded),
                  suffixIcon: IconButton(
                    icon: Icon(_obscure
                        ? Icons.visibility_outlined
                        : Icons.visibility_off_outlined),
                    onPressed: () => setState(() => _obscure = !_obscure),
                  ),
                ),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _confirm,
                obscureText: _obscure,
                autofillHints: const [AutofillHints.newPassword],
                onSubmitted: (_) => _save(),
                decoration: const InputDecoration(
                  hintText: 'Confirm password',
                  prefixIcon: Icon(Icons.lock_outline_rounded),
                ),
              ),
              const SizedBox(height: 18),
              ElevatedButton(
                onPressed: _saving ? null : _save,
                child: _saving
                    ? const SizedBox(
                        height: 20,
                        width: 20,
                        child: CircularProgressIndicator(strokeWidth: 2, color: Colors.white),
                      )
                    : const Text('Save password'),
              ),
              TextButton(
                onPressed: _saving ? null : () => Navigator.of(context).pop(),
                child: const Text('Skip for now'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
