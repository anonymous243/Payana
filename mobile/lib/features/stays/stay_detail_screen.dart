import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/api/api_client.dart';
import '../../core/theme/app_theme.dart';
import '../auth/auth_provider.dart';
import '../auth/login_screen.dart';
import '../bookings/checkout_screen.dart';
import '../wishlist/wishlist_provider.dart';
import 'stay_model.dart';

class StayDetailScreen extends ConsumerStatefulWidget {
  final StaySummary stay;
  const StayDetailScreen({super.key, required this.stay});

  @override
  ConsumerState<StayDetailScreen> createState() => _StayDetailScreenState();
}

class _StayDetailScreenState extends ConsumerState<StayDetailScreen> {
  late DateTime _checkIn;
  late DateTime _checkOut;
  int _guests = 2;
  bool _loadingQuote = false;
  Map<String, dynamic>? _quote;
  bool _available = true;
  String? _availabilityMessage;

  @override
  void initState() {
    super.initState();
    final now = DateTime.now();
    _checkIn = DateTime(now.year, now.month, now.day + 3);
    _checkOut = _checkIn.add(const Duration(days: 2));
    if (widget.stay.maxGuests < _guests) {
      _guests = widget.stay.maxGuests;
    }
    _fetchQuote();
  }

  Future<void> _fetchQuote() async {
    setState(() => _loadingQuote = true);
    final dio = ref.read(dioProvider);
    final fmt = DateFormat('yyyy-MM-dd');

    try {
      final res = await dio.post(
        '/api/stays/${widget.stay.id}/quote',
        data: {
          'checkIn': fmt.format(_checkIn),
          'checkOut': fmt.format(_checkOut),
          'guests': _guests,
        },
      );
      final data = res.data as Map<String, dynamic>;
      if (mounted) {
        setState(() {
          _available = data['available'] != false;
          _availabilityMessage = data['availability_reason']?.toString();
          _quote = data['quote'] as Map<String, dynamic>?;
          _loadingQuote = false;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() => _loadingQuote = false);
      }
    }
  }

  Future<void> _pickDates() async {
    final now = DateTime.now();
    final picked = await showDateRangePicker(
      context: context,
      firstDate: DateTime(now.year, now.month, now.day),
      lastDate: DateTime(now.year + 1, now.month, now.day),
      initialDateRange: DateTimeRange(start: _checkIn, end: _checkOut),
    );
    if (picked != null && picked.end.isAfter(picked.start)) {
      setState(() {
        _checkIn = picked.start;
        _checkOut = picked.end;
      });
      await _fetchQuote();
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    final stay = widget.stay;
    final nights = _checkOut.difference(_checkIn).inDays;
    final fmtDisplay = DateFormat('dd MMM');

    // Totals come only from the server quote (fees + GST included); never added up here.
    final quotedTotal = num.tryParse('${_quote?['total_paid'] ?? ''}');
    final displayTotal = quotedTotal != null
        ? NumberFormat.currency(
            locale: 'en_IN',
            symbol: '₹',
            decimalDigits: 0,
          ).format(quotedTotal)
        : '—';

    return Scaffold(
      appBar: AppBar(
        title: Text(stay.title),
        actions: [
          Builder(
            builder: (context) {
              final saved = ref.watch(wishlistProvider).contains(stay.id);
              return IconButton(
                tooltip: saved ? 'Remove from saved' : 'Save stay',
                icon: Icon(
                  saved
                      ? Icons.favorite_rounded
                      : Icons.favorite_border_rounded,
                  color: saved ? PayanaColors.danger : null,
                ),
                onPressed: () async {
                  if (!ref.read(authProvider).isAuthenticated) {
                    Navigator.of(context).push(
                      MaterialPageRoute(builder: (_) => const LoginScreen()),
                    );
                    return;
                  }
                  final err = await ref
                      .read(wishlistProvider.notifier)
                      .toggle(stay.id);
                  if (err != null && context.mounted) {
                    ScaffoldMessenger.of(
                      context,
                    ).showSnackBar(SnackBar(content: Text(err)));
                  }
                },
              );
            },
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(20),
            child: AspectRatio(
              aspectRatio: 16 / 10,
              child: stay.coverImage.isNotEmpty
                  ? Image.network(
                      stay.coverImage,
                      fit: BoxFit.cover,
                      errorBuilder: (_, _, _) => Container(
                        color: PayanaColors.mintSoft,
                        child: const Icon(Icons.home_work_rounded, size: 48),
                      ),
                    )
                  : Container(
                      color: PayanaColors.mintSoft,
                      child: const Icon(Icons.home_work_rounded, size: 48),
                    ),
            ),
          ),
          const SizedBox(height: 16),
          Text(
            stay.title,
            style: const TextStyle(
              fontSize: 22,
              fontWeight: FontWeight.w800,
              color: PayanaColors.textPrimary,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            '${stay.city}, ${stay.state} · Up to ${stay.maxGuests} guests',
            style: const TextStyle(fontSize: 14, color: PayanaColors.textMuted),
          ),
          const SizedBox(height: 16),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                children: [
                  InkWell(
                    onTap: _pickDates,
                    child: Row(
                      children: [
                        const Icon(
                          Icons.calendar_today_rounded,
                          size: 18,
                          color: PayanaColors.forest,
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Text(
                                'Dates',
                                style: TextStyle(
                                  fontSize: 11,
                                  color: PayanaColors.textMuted,
                                ),
                              ),
                              Text(
                                '${fmtDisplay.format(_checkIn)} → ${fmtDisplay.format(_checkOut)} ($nights night${nights > 1 ? 's' : ''})',
                                style: const TextStyle(
                                  fontWeight: FontWeight.w700,
                                  fontSize: 14,
                                ),
                              ),
                            ],
                          ),
                        ),
                        const Text(
                          'Change',
                          style: TextStyle(
                            color: PayanaColors.forest,
                            fontWeight: FontWeight.w700,
                            fontSize: 13,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const Divider(height: 20),
                  Row(
                    children: [
                      const Icon(
                        Icons.people_outline_rounded,
                        size: 18,
                        color: PayanaColors.forest,
                      ),
                      const SizedBox(width: 10),
                      const Expanded(
                        child: Text(
                          'Guests',
                          style: TextStyle(fontWeight: FontWeight.w600),
                        ),
                      ),
                      IconButton(
                        onPressed: _guests > 1
                            ? () {
                                setState(() => _guests--);
                                _fetchQuote();
                              }
                            : null,
                        icon: const Icon(Icons.remove_circle_outline),
                      ),
                      Text(
                        '$_guests',
                        style: const TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 15,
                        ),
                      ),
                      IconButton(
                        onPressed: _guests < stay.maxGuests
                            ? () {
                                setState(() => _guests++);
                                _fetchQuote();
                              }
                            : null,
                        icon: const Icon(Icons.add_circle_outline),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          if (!_available) ...[
            const SizedBox(height: 12),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: Colors.amber.shade50,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: Colors.amber.shade300),
              ),
              child: Text(
                _availabilityMessage ??
                    'Selected dates are unavailable. Please pick different dates.',
                style: TextStyle(color: Colors.amber.shade900, fontSize: 12.5),
              ),
            ),
          ],
          const SizedBox(height: 14),
          Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: PayanaColors.mintSoft,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: PayanaColors.border),
            ),
            child: const Row(
              children: [
                Icon(Icons.verified_user_outlined, color: PayanaColors.forest),
                SizedBox(width: 10),
                Expanded(
                  child: Text(
                    '24-Hour Host Escrow Protection · Physical Govt ID verified on arrival.',
                    style: TextStyle(
                      fontSize: 12.5,
                      color: PayanaColors.forest,
                    ),
                  ),
                ),
              ],
            ),
          ),
          if (stay.description.isNotEmpty) ...[
            const SizedBox(height: 16),
            Text(
              stay.description,
              style: const TextStyle(
                fontSize: 14,
                height: 1.5,
                color: PayanaColors.textPrimary,
              ),
            ),
          ],
          const SizedBox(height: 20),
          const Text(
            'Location & Directions',
            style: TextStyle(
              fontSize: 17,
              fontWeight: FontWeight.w800,
              color: PayanaColors.textPrimary,
            ),
          ),
          const SizedBox(height: 10),
          Card(
            clipBehavior: Clip.antiAlias,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SizedBox(
                  height: 190,
                  child: FlutterMap(
                    options: MapOptions(
                      initialCenter: stay.coordinates,
                      initialZoom: 12.5,
                    ),
                    children: [
                      TileLayer(
                        urlTemplate:
                            'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                        userAgentPackageName: 'in.payana.payana_app',
                      ),
                      MarkerLayer(
                        markers: [
                          Marker(
                            point: stay.coordinates,
                            width: 44,
                            height: 44,
                            child: Container(
                              decoration: BoxDecoration(
                                color: PayanaColors.forest,
                                shape: BoxShape.circle,
                                border: Border.all(
                                  color: Colors.white,
                                  width: 2.5,
                                ),
                              ),
                              child: const Icon(
                                Icons.home_work_rounded,
                                color: Colors.white,
                                size: 20,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.all(12),
                  child: Row(
                    children: [
                      const Icon(
                        Icons.location_on_outlined,
                        size: 18,
                        color: PayanaColors.forest,
                      ),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          '${stay.city}, ${stay.state}',
                          style: const TextStyle(
                            fontWeight: FontWeight.w600,
                            fontSize: 13,
                          ),
                        ),
                      ),
                      TextButton.icon(
                        onPressed: () async {
                          final c = stay.coordinates;
                          final uri = Uri.parse(
                            'https://www.google.com/maps/search/?api=1&query=${c.latitude},${c.longitude}',
                          );
                          await launchUrl(
                            uri,
                            mode: LaunchMode.externalApplication,
                          );
                        },
                        icon: const Icon(Icons.directions_outlined, size: 17),
                        label: const Text('Google Maps'),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Container(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
          decoration: const BoxDecoration(
            color: Colors.white,
            border: Border(top: BorderSide(color: PayanaColors.border)),
          ),
          child: Row(
            children: [
              Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  _loadingQuote
                      ? const SizedBox(
                          height: 16,
                          width: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : Text(
                          displayTotal,
                          style: const TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.w800,
                            color: PayanaColors.forest,
                          ),
                        ),
                  Text(
                    'total for $nights night${nights > 1 ? 's' : ''}',
                    style: const TextStyle(
                      fontSize: 11,
                      color: PayanaColors.textMuted,
                    ),
                  ),
                ],
              ),
              const SizedBox(width: 16),
              Expanded(
                child: ElevatedButton(
                  onPressed: !_available
                      ? null
                      : () {
                          if (!auth.isAuthenticated) {
                            Navigator.of(context).push(
                              MaterialPageRoute(
                                builder: (_) => const LoginScreen(),
                              ),
                            );
                            return;
                          }
                          Navigator.of(context).push(
                            MaterialPageRoute(
                              builder: (_) => CheckoutScreen(
                                stay: stay,
                                checkIn: _checkIn,
                                checkOut: _checkOut,
                                guests: _guests,
                                initialQuote: _quote,
                              ),
                            ),
                          );
                        },
                  child: Text(
                    auth.isAuthenticated
                        ? 'Continue to Book'
                        : 'Sign in to Book',
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
