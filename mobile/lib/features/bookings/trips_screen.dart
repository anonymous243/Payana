import 'dart:io';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
import '../../core/api/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../auth/auth_provider.dart';
import '../auth/login_screen.dart';

final tripsProvider = FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final auth = ref.watch(authProvider);
  if (!auth.isAuthenticated) return [];
  final dio = ref.watch(dioProvider);
  final res = await dio.get(
    '/api/bookings',
    queryParameters: {'scope': 'trips'},
  );
  final data = res.data as Map<String, dynamic>;
  return (data['bookings'] as List<dynamic>? ?? [])
      .map((e) => Map<String, dynamic>.from(e as Map))
      .toList();
});

class TripsScreen extends ConsumerStatefulWidget {
  const TripsScreen({super.key});

  @override
  ConsumerState<TripsScreen> createState() => _TripsScreenState();
}

class _TripsScreenState extends ConsumerState<TripsScreen> {
  String? _busyBookingId;

  Future<void> _downloadAndOpenPdf({
    required String bookingId,
    required String bookingRef,
    required bool isCreditNote,
  }) async {
    setState(() => _busyBookingId = bookingId);
    final dio = ref.read(dioProvider);
    final endpoint = isCreditNote
        ? '/api/bookings/$bookingId/credit-note?format=pdf'
        : '/api/bookings/$bookingId/invoice?format=pdf';

    try {
      final res = await dio.get<List<int>>(
        endpoint,
        options: Options(responseType: ResponseType.bytes),
      );
      final bytes = res.data;
      if (bytes == null || bytes.isEmpty) {
        throw Exception('Empty PDF response');
      }

      final dir = await getTemporaryDirectory();
      final prefix = isCreditNote ? 'credit_note' : 'tax_invoice';
      final file = File('${dir.path}/payana_${prefix}_$bookingRef.pdf');
      await file.writeAsBytes(bytes, flush: true);

      final result = await OpenFilex.open(file.path);
      if (result.type != ResultType.done && mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('Saved PDF to ${file.path}')));
      }
    } on DioException catch (e) {
      final msg =
          (e.response?.data is Map ? e.response?.data['error'] : null) ??
          'Could not download ${isCreditNote ? 'credit note' : 'tax invoice'}.';
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(msg.toString())));
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('Failed to open PDF: $e')));
      }
    } finally {
      if (mounted) setState(() => _busyBookingId = null);
    }
  }

  Future<void> _startCancelFlow({
    required String bookingId,
    required String bookingRef,
    required String propertyTitle,
  }) async {
    setState(() => _busyBookingId = bookingId);
    final dio = ref.read(dioProvider);

    try {
      final res = await dio.post('/api/bookings/$bookingId/cancel-preview');
      final data = res.data as Map<String, dynamic>;
      final preview = (data['preview'] as Map<String, dynamic>?) ?? {};

      if (!mounted) return;
      setState(() => _busyBookingId = null);

      final reasonController = TextEditingController();
      final refundPaise = preview['refundAmountPaise'] ?? 0;
      final refundInr = (refundPaise is num ? refundPaise / 100 : 0)
          .toStringAsFixed(0);
      final cutoffHours = preview['cutoffHoursRemaining'];
      final policyName =
          (preview['policyTier'] ?? preview['policyName'] ?? 'Standard')
              .toString();
      final explanation =
          (preview['explanation'] ??
                  'Refund calculated per cancellation policy.')
              .toString();

      final confirmed = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text('Cancel $bookingRef?'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  propertyTitle,
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 10),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: PayanaColors.mintSoft,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: PayanaColors.border),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Estimated Refund: ₹$refundInr',
                        style: const TextStyle(
                          fontWeight: FontWeight.w800,
                          color: PayanaColors.forest,
                          fontSize: 15,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Policy: $policyName',
                        style: const TextStyle(
                          fontSize: 12,
                          color: PayanaColors.textMuted,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(explanation, style: const TextStyle(fontSize: 12)),
                    ],
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: reasonController,
                  decoration: const InputDecoration(
                    labelText: 'Reason for cancellation (optional)',
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Keep Booking'),
            ),
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: PayanaColors.danger,
                minimumSize: const Size(120, 42),
              ),
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('Confirm Cancel'),
            ),
          ],
        ),
      );

      if (confirmed != true || !mounted) return;

      setState(() => _busyBookingId = bookingId);
      await dio.post(
        '/api/bookings/$bookingId/cancel',
        data: {
          'reason': reasonController.text.trim().isEmpty
              ? 'Guest requested cancellation from mobile app'
              : reasonController.text.trim(),
          'expected_refund_paise': refundPaise,
          'expected_cutoff_hours': ?cutoffHours,
        },
      );

      ref.invalidate(tripsProvider);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              'Booking $bookingRef cancelled. Refund ₹$refundInr initiated.',
            ),
            backgroundColor: PayanaColors.forest,
          ),
        );
      }
    } on DioException catch (e) {
      final msg =
          (e.response?.data is Map ? e.response?.data['error'] : null) ??
          'Could not cancel booking.';
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(msg.toString())));
      }
    } finally {
      if (mounted) setState(() => _busyBookingId = null);
    }
  }

  Future<void> _startReviewFlow({
    required String bookingId,
    required String bookingRef,
    required String propertyTitle,
  }) async {
    int rating = 5;
    int cleanliness = 5;
    int accuracy = 5;
    int location = 5;
    int value = 5;
    final commentController = TextEditingController();

    final submitted = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) {
          Widget buildStarRow(
            String label,
            int current,
            ValueChanged<int> onPick,
          ) {
            return Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(label, style: const TextStyle(fontSize: 13)),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: List.generate(5, (i) {
                    final star = i + 1;
                    return InkWell(
                      onTap: () => setDialogState(() => onPick(star)),
                      child: Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 2),
                        child: Icon(
                          star <= current
                              ? Icons.star_rounded
                              : Icons.star_border_rounded,
                          color: PayanaColors.gold,
                          size: 22,
                        ),
                      ),
                    );
                  }),
                ),
              ],
            );
          }

          return AlertDialog(
            title: Text('Review $propertyTitle'),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Booking Ref: $bookingRef',
                    style: const TextStyle(
                      fontSize: 12,
                      color: PayanaColors.textMuted,
                    ),
                  ),
                  const SizedBox(height: 12),
                  buildStarRow('Overall', rating, (v) => rating = v),
                  const SizedBox(height: 6),
                  buildStarRow(
                    'Cleanliness',
                    cleanliness,
                    (v) => cleanliness = v,
                  ),
                  const SizedBox(height: 6),
                  buildStarRow('Accuracy', accuracy, (v) => accuracy = v),
                  const SizedBox(height: 6),
                  buildStarRow('Location', location, (v) => location = v),
                  const SizedBox(height: 6),
                  buildStarRow('Value', value, (v) => value = v),
                  const SizedBox(height: 12),
                  TextField(
                    controller: commentController,
                    maxLines: 3,
                    decoration: const InputDecoration(
                      labelText: 'Share your experience (min 10 chars)',
                      hintText: 'How was the hospitality, food, and stay?',
                    ),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.of(ctx).pop(false),
                child: const Text('Cancel'),
              ),
              ElevatedButton(
                style: ElevatedButton.styleFrom(
                  minimumSize: const Size(120, 42),
                ),
                onPressed: () {
                  if (commentController.text.trim().length < 10) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        content: Text('Please write at least 10 characters.'),
                      ),
                    );
                    return;
                  }
                  Navigator.of(ctx).pop(true);
                },
                child: const Text('Submit Review'),
              ),
            ],
          );
        },
      ),
    );

    if (submitted != true || !mounted) return;

    setState(() => _busyBookingId = bookingId);
    final dio = ref.read(dioProvider);

    try {
      await dio.post(
        '/api/reviews',
        data: {
          'bookingId': bookingId,
          'rating': rating,
          'cleanliness': cleanliness,
          'accuracy': accuracy,
          'location': location,
          'value': value,
          'comment': commentController.text.trim(),
        },
      );
      ref.invalidate(tripsProvider);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Thank you! Your review has been submitted.'),
            backgroundColor: PayanaColors.forest,
          ),
        );
      }
    } on DioException catch (e) {
      final msg =
          (e.response?.data is Map ? e.response?.data['error'] : null) ??
          'Could not submit review.';
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(msg.toString())));
      }
    } finally {
      if (mounted) setState(() => _busyBookingId = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);

    if (!auth.isAuthenticated) {
      return Scaffold(
        appBar: AppBar(title: const Text('My Trips')),
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(
                  Icons.luggage_rounded,
                  size: 56,
                  color: PayanaColors.forest,
                ),
                const SizedBox(height: 12),
                const Text(
                  'Sign in to view your bookings',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 6),
                const Text(
                  'Access booking vouchers, check-in tips, and official GST tax invoices.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: PayanaColors.textMuted),
                ),
                const SizedBox(height: 20),
                ElevatedButton(
                  onPressed: () {
                    Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const LoginScreen()),
                    );
                  },
                  child: const Text('Sign In with Email OTP'),
                ),
              ],
            ),
          ),
        ),
      );
    }

    final tripsAsync = ref.watch(tripsProvider);

    return Scaffold(
      appBar: AppBar(
        title: const Text('My Trips'),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh_rounded),
            onPressed: () => ref.invalidate(tripsProvider),
          ),
        ],
      ),
      body: tripsAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (err, _) => Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Text('Could not load trips: $err'),
          ),
        ),
        data: (bookings) {
          if (bookings.isEmpty) {
            return const Center(
              child: Padding(
                padding: EdgeInsets.all(24),
                child: Text(
                  'No reservations yet. Explore homestays to book your first trip!',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: PayanaColors.textMuted),
                ),
              ),
            );
          }

          return RefreshIndicator(
            onRefresh: () async => ref.invalidate(tripsProvider),
            child: ListView.separated(
              padding: const EdgeInsets.all(16),
              itemCount: bookings.length,
              separatorBuilder: (_, _) => const SizedBox(height: 12),
              itemBuilder: (context, index) {
                final b = bookings[index];
                final bookingId = (b['id'] ?? b['booking_ref'] ?? '')
                    .toString();
                final refCode = (b['booking_ref'] ?? b['id'] ?? '').toString();
                final title =
                    (b['property_title'] ?? b['stay_title'] ?? 'Payana Stay')
                        .toString();
                final status = (b['status'] ?? 'Confirmed').toString();
                final total = (b['total_paid'] ?? b['total_amount'] ?? 0);
                final isCancelled = status.toLowerCase().contains('cancel');
                final isBusy = _busyBookingId == bookingId;
                // Invoices exist only once payment went through.
                final isUnpaid = status == 'Pending Payment';
                final totalText = NumberFormat.currency(
                  locale: 'en_IN',
                  symbol: '₹',
                  decimalDigits: 0,
                ).format(num.tryParse(total.toString()) ?? 0);

                return Card(
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Text(
                              refCode,
                              style: const TextStyle(
                                fontWeight: FontWeight.w700,
                                color: PayanaColors.gold,
                              ),
                            ),
                            const Spacer(),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 10,
                                vertical: 4,
                              ),
                              decoration: BoxDecoration(
                                color: isCancelled
                                    ? Colors.red.shade50
                                    : PayanaColors.mintSoft,
                                borderRadius: BorderRadius.circular(20),
                              ),
                              child: Text(
                                status,
                                style: TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                  color: isCancelled
                                      ? PayanaColors.danger
                                      : PayanaColors.forest,
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Text(
                          title,
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          '${b['check_in'] ?? ''} → ${b['check_out'] ?? ''} · $totalText',
                          style: const TextStyle(
                            fontSize: 13,
                            color: PayanaColors.textMuted,
                          ),
                        ),
                        const SizedBox(height: 12),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            if (!isUnpaid)
                              OutlinedButton.icon(
                                onPressed: isBusy
                                    ? null
                                    : () => _downloadAndOpenPdf(
                                        bookingId: bookingId,
                                        bookingRef: refCode,
                                        isCreditNote: false,
                                      ),
                                icon: const Icon(
                                  Icons.picture_as_pdf_outlined,
                                  size: 16,
                                ),
                                label: const Text('Tax Invoice'),
                              ),
                            if (isCancelled)
                              OutlinedButton.icon(
                                onPressed: isBusy
                                    ? null
                                    : () => _downloadAndOpenPdf(
                                        bookingId: bookingId,
                                        bookingRef: refCode,
                                        isCreditNote: true,
                                      ),
                                icon: const Icon(
                                  Icons.receipt_long_outlined,
                                  size: 16,
                                ),
                                label: const Text('Credit Note'),
                              )
                            else if (status.toLowerCase() == 'completed')
                              OutlinedButton.icon(
                                onPressed: isBusy
                                    ? null
                                    : () => _startReviewFlow(
                                        bookingId: bookingId,
                                        bookingRef: refCode,
                                        propertyTitle: title,
                                      ),
                                style: OutlinedButton.styleFrom(
                                  foregroundColor: PayanaColors.forest,
                                  side: const BorderSide(
                                    color: PayanaColors.forest,
                                  ),
                                ),
                                icon: const Icon(
                                  Icons.star_outline_rounded,
                                  size: 16,
                                ),
                                label: const Text('Write Review'),
                              )
                            else if (status == 'Confirmed' ||
                                status == 'Pending Payment')
                              OutlinedButton.icon(
                                onPressed: isBusy
                                    ? null
                                    : () => _startCancelFlow(
                                        bookingId: bookingId,
                                        bookingRef: refCode,
                                        propertyTitle: title,
                                      ),
                                style: OutlinedButton.styleFrom(
                                  foregroundColor: PayanaColors.danger,
                                  side: const BorderSide(
                                    color: PayanaColors.danger,
                                  ),
                                ),
                                icon: const Icon(
                                  Icons.cancel_outlined,
                                  size: 16,
                                ),
                                label: const Text('Cancel'),
                              ),
                          ],
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
          );
        },
      ),
    );
  }
}
