import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:razorpay_flutter/razorpay_flutter.dart';
import '../../core/api/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../auth/auth_provider.dart';
import '../stays/stay_model.dart';
import 'trips_screen.dart';

class CheckoutScreen extends ConsumerStatefulWidget {
  final StaySummary stay;
  final DateTime checkIn;
  final DateTime checkOut;
  final int guests;
  final Map<String, dynamic>? initialQuote;

  const CheckoutScreen({
    super.key,
    required this.stay,
    required this.checkIn,
    required this.checkOut,
    required this.guests,
    this.initialQuote,
  });

  @override
  ConsumerState<CheckoutScreen> createState() => _CheckoutScreenState();
}

class _CheckoutScreenState extends ConsumerState<CheckoutScreen> {
  final _nameController = TextEditingController();
  final _emailController = TextEditingController();
  final _phoneController = TextEditingController();
  final _notesController = TextEditingController();

  late Razorpay _razorpay;
  bool _processing = false;
  String? _error;
  String? _confirmedBookingRef;
  double? _confirmedAmount;

  String? _pendingOrderId;
  String? _pendingBookingRef;

  int get _nights {
    final diff = widget.checkOut.difference(widget.checkIn).inDays;
    return diff > 0 ? diff : 1;
  }

  @override
  void initState() {
    super.initState();
    final user = ref.read(authProvider).user;
    if (user != null) {
      _nameController.text = user.fullName;
      if (user.email != null) _emailController.text = user.email!;
      if (user.phone != null) {
        _phoneController.text = user.phone!.replaceAll('+91', '');
      }
    }

    _razorpay = Razorpay();
    _razorpay.on(Razorpay.EVENT_PAYMENT_SUCCESS, _onRazorpaySuccess);
    _razorpay.on(Razorpay.EVENT_PAYMENT_ERROR, _onRazorpayError);
    _razorpay.on(Razorpay.EVENT_EXTERNAL_WALLET, _onExternalWallet);
  }

  @override
  void dispose() {
    _razorpay.clear();
    _nameController.dispose();
    _emailController.dispose();
    _phoneController.dispose();
    _notesController.dispose();
    super.dispose();
  }

  Future<void> _onRazorpaySuccess(PaymentSuccessResponse response) async {
    await _verifyPayment(
      orderId: response.orderId ?? _pendingOrderId ?? '',
      paymentId: response.paymentId ?? '',
      signature: response.signature ?? '',
      bookingRef: _pendingBookingRef ?? '',
    );
  }

  void _onRazorpayError(PaymentFailureResponse response) {
    if (!mounted) return;
    setState(() {
      _processing = false;
      _error = response.message ?? 'Payment cancelled or failed at gateway.';
    });
  }

  void _onExternalWallet(ExternalWalletResponse response) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text('Selected wallet: ${response.walletName}')),
    );
  }

  Future<void> _startPayment() async {
    final name = _nameController.text.trim();
    final email = _emailController.text.trim();
    final phone = _phoneController.text.replaceAll(RegExp(r'\D'), '');

    if (name.isEmpty || !email.contains('@') || phone.length < 10) {
      setState(() {
        _error = 'Please enter valid name, email, and 10-digit mobile number.';
      });
      return;
    }

    setState(() {
      _processing = true;
      _error = null;
    });

    final dio = ref.read(dioProvider);
    final fmt = DateFormat('yyyy-MM-dd');

    try {
      final orderRes = await dio.post(
        '/api/payments/create-order',
        data: {
          'stayId': widget.stay.id,
          'propertyId': widget.stay.id,
          'checkIn': fmt.format(widget.checkIn),
          'rawCheckIn': fmt.format(widget.checkIn),
          'checkOut': fmt.format(widget.checkOut),
          'rawCheckOut': fmt.format(widget.checkOut),
          'nights': _nights,
          'guests': widget.guests,
          'guestName': name,
          'guestEmail': email,
          'guestPhone': '+91$phone',
          'specialRequests': _notesController.text.trim(),
          'idType': 'Government ID',
          'idNumber': 'Physical verification on arrival',
        },
      );

      final data = orderRes.data as Map<String, dynamic>;
      final orderId = (data['orderId'] ?? '').toString();
      final bookingRef = (data['bookingRef'] ?? '').toString();
      final amountPaise = data['amount'] ?? 0;
      final amountInr =
          double.tryParse((data['amountInINR'] ?? '0').toString()) ?? 0;
      final keyId = (data['keyId'] ?? '').toString();
      final isLive = data['isLive'] == true;

      _pendingOrderId = orderId;
      _pendingBookingRef = bookingRef;
      _confirmedAmount = amountInr;

      // Always pay through Razorpay (test or live keys). Never fabricate a
      // payment or signature on the client: the server only confirms bookings
      // with a real Razorpay signature.
      if (!isLive ||
          keyId.isEmpty ||
          orderId.isEmpty ||
          orderId.startsWith('order_demo_')) {
        if (mounted) {
          setState(() {
            _processing = false;
            _error =
                'Payment gateway is currently unavailable. Please try again shortly.';
          });
        }
        return;
      }

      _razorpay.open({
        'key': keyId,
        'amount': amountPaise,
        'currency': data['currency'] ?? 'INR',
        'name': 'Payana Stays',
        'description': '${widget.stay.title} ($_nights nights)',
        'order_id': orderId,
        'prefill': {
          'name': name,
          'email': email,
          'contact': phone,
        },
        'theme': {'color': '#0C2B24'},
      });
    } on DioException catch (e) {
      final msg =
          (e.response?.data is Map ? e.response?.data['error'] : null) ??
              'Could not initialize payment order.';
      if (mounted) {
        setState(() {
          _processing = false;
          _error = msg.toString();
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _processing = false;
          _error = 'Could not start payment. Please try again.';
        });
      }
    }
  }

  Future<void> _verifyPayment({
    required String orderId,
    required String paymentId,
    required String signature,
    required String bookingRef,
  }) async {
    final dio = ref.read(dioProvider);
    try {
      await dio.post(
        '/api/payments/verify',
        data: {
          'razorpay_order_id': orderId,
          'razorpay_payment_id': paymentId,
          'razorpay_signature': signature,
          'bookingRef': bookingRef,
          'paymentMethod': 'UPI',
        },
      );

      ref.invalidate(tripsProvider);

      if (mounted) {
        setState(() {
          _processing = false;
          _confirmedBookingRef = bookingRef;
        });
      }
    } on DioException catch (e) {
      final msg =
          (e.response?.data is Map ? e.response?.data['error'] : null) ??
              'Payment verification failed.';
      if (mounted) {
        setState(() {
          _processing = false;
          _error = msg.toString();
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_confirmedBookingRef != null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Booking Confirmed')),
        body: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(
                padding: const EdgeInsets.all(24),
                decoration: BoxDecoration(
                  color: PayanaColors.forest,
                  borderRadius: BorderRadius.circular(24),
                ),
                child: Column(
                  children: [
                    const Icon(
                      Icons.check_circle_rounded,
                      color: Color(0xFF4ADE80),
                      size: 56,
                    ),
                    const SizedBox(height: 12),
                    const Text(
                      'Booking Confirmed!',
                      style: TextStyle(
                        color: Colors.white,
                        fontSize: 22,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Ref: $_confirmedBookingRef',
                      style: const TextStyle(
                        color: PayanaColors.gold,
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    if (_confirmedAmount != null) ...[
                      const SizedBox(height: 8),
                      Text(
                        'Total Paid: ₹${_confirmedAmount!.toStringAsFixed(0)}',
                        style: const TextStyle(color: Colors.white70),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(height: 16),
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: PayanaColors.mintSoft,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: PayanaColors.border),
                ),
                child: const Text(
                  'Check-in Tip: Please carry any valid government ID (Aadhaar, Passport, or DL) for quick in-person verification upon arrival.',
                  style: TextStyle(fontSize: 13, color: PayanaColors.forest),
                ),
              ),
              const Spacer(),
              ElevatedButton(
                onPressed: () {
                  Navigator.of(context).popUntil((route) => route.isFirst);
                },
                child: const Text('Back to Explore'),
              ),
            ],
          ),
        ),
      );
    }

    final fmtDisplay = DateFormat('dd MMM yyyy');
    // Amounts shown here come from the server quote; Razorpay charges the server's
    // create-order amount, which is the same calculation.
    final quote = widget.initialQuote;
    final money = NumberFormat.currency(locale: 'en_IN', symbol: '₹', decimalDigits: 0);
    num? q(String key) => quote == null ? null : num.tryParse('${quote[key] ?? ''}');
    final quotedTotal = q('total_paid');
    final totalText = quotedTotal != null ? money.format(quotedTotal) : '—';
    final breakdown = <(String, num?)>[
      ('Stay ($_nights night${_nights > 1 ? 's' : ''})', q('base_price')),
      ('Cleaning fee', q('cleaning_fee')),
      ('Discount', q('discount')),
      ('Room GST', q('room_gst')),
      ('Service fee', q('guest_fee')),
      ('GST on service fee', q('guest_fee_gst')),
    ].where((e) => e.$2 != null && e.$2 != 0).toList();

    return Scaffold(
      appBar: AppBar(title: const Text('Express Checkout')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    widget.stay.title,
                    style: const TextStyle(
                      fontSize: 17,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${fmtDisplay.format(widget.checkIn)} → ${fmtDisplay.format(widget.checkOut)} · $_nights night${_nights > 1 ? 's' : ''} · ${widget.guests} guest${widget.guests > 1 ? 's' : ''}',
                    style: const TextStyle(
                      fontSize: 13,
                      color: PayanaColors.textMuted,
                    ),
                  ),
                  const Divider(height: 24),
                  for (final line in breakdown)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(line.$1,
                              style: const TextStyle(
                                  fontSize: 13, color: PayanaColors.textMuted)),
                          Text(
                            line.$1 == 'Discount'
                                ? '− ${money.format(line.$2!.abs())}'
                                : money.format(line.$2),
                            style: const TextStyle(fontSize: 13),
                          ),
                        ],
                      ),
                    ),
                  if (breakdown.isNotEmpty) const SizedBox(height: 6),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text(
                        'Total Payable (incl. taxes)',
                        style: TextStyle(fontWeight: FontWeight.w700),
                      ),
                      Text(
                        totalText,
                        style: const TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w800,
                          color: PayanaColors.forest,
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
          if (_error != null) ...[
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Colors.red.shade50,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: Colors.red.shade200),
              ),
              child: Text(
                _error!,
                style: TextStyle(color: Colors.red.shade800, fontSize: 13),
              ),
            ),
            const SizedBox(height: 12),
          ],
          const Text(
            'Primary Guest Details',
            style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _nameController,
            decoration: const InputDecoration(
              labelText: 'Full Legal Name',
              prefixIcon: Icon(Icons.person_outline),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _emailController,
            keyboardType: TextInputType.emailAddress,
            decoration: const InputDecoration(
              labelText: 'Email Address',
              prefixIcon: Icon(Icons.email_outlined),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _phoneController,
            keyboardType: TextInputType.phone,
            maxLength: 10,
            decoration: const InputDecoration(
              labelText: '10-Digit Mobile (WhatsApp updates)',
              prefixText: '+91 ',
              prefixIcon: Icon(Icons.phone_outlined),
            ),
          ),
          const SizedBox(height: 8),
          Container(
            padding: const EdgeInsets.all(12),
            decoration: BoxDecoration(
              color: PayanaColors.mintSoft,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: PayanaColors.border),
            ),
            child: const Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.shield_outlined,
                    size: 18, color: PayanaColors.forest),
                SizedBox(width: 8),
                Expanded(
                  child: Text(
                    'Physical ID Check: Please present any valid government ID (Aadhaar, Passport, or DL) in person upon arrival for check-in.',
                    style: TextStyle(fontSize: 12, color: PayanaColors.textMuted),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _notesController,
            maxLines: 2,
            decoration: const InputDecoration(
              labelText: 'Special Requests (Optional)',
              hintText: 'Arrival time, dietary preference...',
            ),
          ),
          const SizedBox(height: 24),
          ElevatedButton(
            onPressed: _processing ? null : _startPayment,
            child: _processing
                ? const SizedBox(
                    height: 20,
                    width: 20,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : Text(quotedTotal != null
                    ? 'Pay $totalText & Book'
                    : 'Continue to payment'),
          ),
        ],
      ),
    );
  }
}
