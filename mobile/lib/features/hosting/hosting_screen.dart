import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/api/api_client.dart';
import '../../core/theme/app_theme.dart';

/// Bookings at the signed-in host's properties (server limits this to their own listings).
final hostingBookingsProvider =
    FutureProvider.autoDispose<List<Map<String, dynamic>>>((ref) async {
      final dio = ref.watch(dioProvider);
      final res = await dio.get('/api/bookings');
      final data = res.data as Map<String, dynamic>;
      return (data['bookings'] as List<dynamic>? ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          // Unpaid holds are not bookings yet.
          .where((b) => b['status'] != 'Pending Payment')
          .toList();
    });

class HostingScreen extends ConsumerStatefulWidget {
  const HostingScreen({super.key});

  @override
  ConsumerState<HostingScreen> createState() => _HostingScreenState();
}

class _HostingScreenState extends ConsumerState<HostingScreen> {
  String? _busyRef;
  final _money = NumberFormat.currency(
    locale: 'en_IN',
    symbol: '₹',
    decimalDigits: 0,
  );

  DateTime? _date(dynamic v) {
    if (v == null) return null;
    final s = v.toString();
    return DateTime.tryParse(s.length >= 10 ? s.substring(0, 10) : s);
  }

  String _fmt(dynamic v) {
    final d = _date(v);
    return d == null ? '' : DateFormat('dd MMM yyyy').format(d);
  }

  void _toast(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  Future<void> _checkInAction(String bookingRef, String action) async {
    final arrived = action == 'check_in';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(arrived ? 'Guest arrived?' : 'Report a no-show?'),
        content: Text(
          arrived
              ? 'Confirm that the guest for $bookingRef has arrived. Your payout becomes eligible 24 hours later unless the guest reports a problem.'
              : 'Report that the guest for $bookingRef did not arrive. Payana reviews it before anything is cancelled or refunded.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Not now'),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(arrived ? 'Yes, arrived' : 'Report no-show'),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() => _busyRef = bookingRef);
    try {
      final res = await ref
          .read(dioProvider)
          .post(
            '/api/host/bookings/$bookingRef/check-in',
            data: {'action': action},
          );
      final data = (res.data as Map?) ?? {};
      if (arrived) {
        final at = DateTime.tryParse('${data['payoutEligibleAt'] ?? ''}');
        _toast(
          at == null
              ? 'Guest checked in.'
              : 'Guest checked in. Payout eligible on ${DateFormat('dd MMM, h:mm a').format(at.toLocal())}.',
        );
      } else {
        _toast('No-show reported. Payana support will review it.');
      }
      ref.invalidate(hostingBookingsProvider);
    } on DioException catch (e) {
      final msg = (e.response?.data is Map)
          ? (e.response!.data['error']?.toString())
          : null;
      _toast(msg ?? 'Could not save. Check your connection and try again.');
    } finally {
      if (mounted) setState(() => _busyRef = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final bookings = ref.watch(hostingBookingsProvider);
    final today = DateTime.now();
    final todayKey = DateTime(today.year, today.month, today.day);

    return Scaffold(
      appBar: AppBar(title: const Text('Hosting')),
      body: bookings.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, _) => Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text('Could not load your bookings.'),
                const SizedBox(height: 12),
                OutlinedButton(
                  onPressed: () => ref.invalidate(hostingBookingsProvider),
                  child: const Text('Try again'),
                ),
              ],
            ),
          ),
        ),
        data: (all) {
          // Upcoming and current stays first (soonest check-in), then past ones.
          final current = <Map<String, dynamic>>[];
          final past = <Map<String, dynamic>>[];
          for (final b in all) {
            final out = _date(b['check_out']);
            final status = '${b['status']}'.toLowerCase();
            if (out != null &&
                !out.isBefore(todayKey) &&
                !status.contains('cancel')) {
              current.add(b);
            } else {
              past.add(b);
            }
          }
          current.sort(
            (a, b) => (_date(a['check_in']) ?? todayKey).compareTo(
              _date(b['check_in']) ?? todayKey,
            ),
          );

          return RefreshIndicator(
            onRefresh: () async => ref.invalidate(hostingBookingsProvider),
            child: ListView(
              padding: const EdgeInsets.all(16),
              children: [
                if (all.isEmpty)
                  const Padding(
                    padding: EdgeInsets.only(top: 80),
                    child: Center(
                      child: Text(
                        'No bookings yet.\nManage listings, calendar and payouts on payana.in/host.',
                        textAlign: TextAlign.center,
                        style: TextStyle(color: PayanaColors.textMuted),
                      ),
                    ),
                  ),
                if (current.isNotEmpty) _header('Upcoming & current'),
                for (final b in current) _card(b, todayKey, actionable: true),
                if (past.isNotEmpty) _header('Past & cancelled'),
                for (final b in past) _card(b, todayKey, actionable: false),
              ],
            ),
          );
        },
      ),
    );
  }

  Widget _header(String text) => Padding(
    padding: const EdgeInsets.fromLTRB(4, 8, 4, 8),
    child: Text(
      text,
      style: const TextStyle(
        fontSize: 13,
        fontWeight: FontWeight.w700,
        color: PayanaColors.textMuted,
      ),
    ),
  );

  Widget _card(
    Map<String, dynamic> b,
    DateTime todayKey, {
    required bool actionable,
  }) {
    final bookingRef = '${b['booking_ref'] ?? b['id'] ?? ''}';
    final status = '${b['status'] ?? ''}';
    final title = '${b['property_title'] ?? b['stay_name'] ?? 'Your stay'}';
    final guest = '${b['guest_name'] ?? 'Guest'}';
    final guests = b['guests'];
    final payout = num.tryParse('${b['net_host_payout'] ?? ''}');
    final phone = b['guest_phone']?.toString();
    // The server hides contact details outside the stay window (masked or empty).
    final canCall =
        phone != null &&
        phone.isNotEmpty &&
        !phone.contains('*') &&
        !phone.toUpperCase().contains('X');
    final checkIn = _date(b['check_in']);
    final arrivalDue = checkIn != null && !checkIn.isAfter(todayKey);
    final noShowReported = b['no_show_reported_at'] != null;
    final busy = _busyRef == bookingRef;
    final isCancelled = status.toLowerCase().contains('cancel');

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Text(
                  bookingRef,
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
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 4),
            Text(
              '$guest${guests != null ? ' · $guests guest${guests.toString() == '1' ? '' : 's'}' : ''}',
              style: const TextStyle(fontSize: 13),
            ),
            Text(
              '${_fmt(b['check_in'])} → ${_fmt(b['check_out'])}',
              style: const TextStyle(
                fontSize: 13,
                color: PayanaColors.textMuted,
              ),
            ),
            if (payout != null && payout > 0)
              Text(
                'Your payout: ${_money.format(payout)}',
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w600,
                  color: PayanaColors.forest,
                ),
              ),
            if (noShowReported)
              const Padding(
                padding: EdgeInsets.only(top: 6),
                child: Text(
                  'No-show reported · under review',
                  style: TextStyle(fontSize: 12, color: PayanaColors.danger),
                ),
              ),
            if (actionable && (canCall || status == 'Confirmed')) ...[
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  if (canCall)
                    OutlinedButton.icon(
                      onPressed: () =>
                          launchUrl(Uri(scheme: 'tel', path: phone)),
                      icon: const Icon(Icons.call_outlined, size: 16),
                      label: const Text('Call guest'),
                    ),
                  if (status == 'Confirmed' &&
                      arrivalDue &&
                      !noShowReported) ...[
                    ElevatedButton.icon(
                      onPressed: busy
                          ? null
                          : () => _checkInAction(bookingRef, 'check_in'),
                      icon: const Icon(Icons.how_to_reg_outlined, size: 16),
                      label: const Text('Guest arrived'),
                    ),
                    OutlinedButton(
                      onPressed: busy
                          ? null
                          : () => _checkInAction(bookingRef, 'no_show'),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: PayanaColors.danger,
                        side: const BorderSide(color: PayanaColors.danger),
                      ),
                      child: const Text('No-show'),
                    ),
                  ],
                ],
              ),
            ],
          ],
        ),
      ),
    );
  }
}
