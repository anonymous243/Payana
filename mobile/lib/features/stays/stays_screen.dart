import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:latlong2/latlong.dart';
import '../../core/api/api_client.dart';
import '../../core/theme/app_theme.dart';
import 'stay_detail_screen.dart';
import 'stay_model.dart';

final staysListProvider = FutureProvider<List<StaySummary>>((ref) async {
  final dio = ref.watch(dioProvider);
  final res = await dio.get('/api/properties');
  final data = res.data as Map<String, dynamic>;
  final list = (data['properties'] as List<dynamic>? ?? []);
  return list
      .map((item) => StaySummary.fromJson(item as Map<String, dynamic>))
      .toList();
});

class StaysScreen extends ConsumerStatefulWidget {
  const StaysScreen({super.key});

  @override
  ConsumerState<StaysScreen> createState() => _StaysScreenState();
}

class _StaysScreenState extends ConsumerState<StaysScreen> {
  String _searchQuery = '';
  String _selectedDestination = 'All';
  bool _showMap = false;
  StaySummary? _selectedMapStay;

  static const List<String> _destinations = [
    'All',
    'Coorg',
    'Hampi',
    'Chikmagalur',
    'Goa',
    'Kerala',
    'Rishikesh',
  ];

  @override
  Widget build(BuildContext context) {
    final staysAsync = ref.watch(staysListProvider);

    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            ClipOval(
              child: Image.asset(
                'assets/images/payana_logo.png',
                width: 30,
                height: 30,
                fit: BoxFit.cover,
              ),
            ),
            const SizedBox(width: 10),
            const Text(
              'Payana',
              style: TextStyle(fontWeight: FontWeight.w800, letterSpacing: -0.5),
            ),
          ],
        ),
        actions: [
          TextButton.icon(
            onPressed: () => setState(() => _showMap = !_showMap),
            icon: Icon(
              _showMap ? Icons.view_list_rounded : Icons.map_outlined,
              size: 18,
              color: PayanaColors.forest,
            ),
            label: Text(
              _showMap ? 'List' : 'Map',
              style: const TextStyle(
                color: PayanaColors.forest,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
          IconButton(
            icon: const Icon(Icons.refresh_rounded),
            onPressed: () => ref.invalidate(staysListProvider),
          ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
            child: TextField(
              onChanged: (v) => setState(() => _searchQuery = v.trim()),
              decoration: const InputDecoration(
                hintText: 'Search Coorg, Hampi, Goa, Chikmagalur...',
                prefixIcon: Icon(Icons.search_rounded),
              ),
            ),
          ),
          SizedBox(
            height: 44,
            child: ListView.separated(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              scrollDirection: Axis.horizontal,
              itemCount: _destinations.length,
              separatorBuilder: (_, _) => const SizedBox(width: 8),
              itemBuilder: (context, idx) {
                final dest = _destinations[idx];
                final active = _selectedDestination == dest;
                return ChoiceChip(
                  label: Text(dest),
                  selected: active,
                  selectedColor: PayanaColors.forest,
                  backgroundColor: Colors.white,
                  side: const BorderSide(color: PayanaColors.border),
                  labelStyle: TextStyle(
                    fontSize: 12.5,
                    fontWeight: FontWeight.w600,
                    color: active ? Colors.white : PayanaColors.forest,
                  ),
                  onSelected: (_) =>
                      setState(() => _selectedDestination = dest),
                );
              },
            ),
          ),
          const SizedBox(height: 8),
          Expanded(
            child: staysAsync.when(
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (_, _) => Center(
                child: Padding(
                  padding: const EdgeInsets.all(28),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Container(
                        padding: const EdgeInsets.all(18),
                        decoration: const BoxDecoration(
                          color: PayanaColors.mintSoft,
                          shape: BoxShape.circle,
                        ),
                        child: const Icon(
                          Icons.wifi_off_rounded,
                          size: 36,
                          color: PayanaColors.forest,
                        ),
                      ),
                      const SizedBox(height: 16),
                      const Text(
                        'Could not connect to Payana',
                        style: TextStyle(
                          fontSize: 17,
                          fontWeight: FontWeight.w800,
                          color: PayanaColors.textPrimary,
                        ),
                      ),
                      const SizedBox(height: 6),
                      const Text(
                        'Please check your internet connection or try again in a moment.',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 13,
                          color: PayanaColors.textMuted,
                        ),
                      ),
                      const SizedBox(height: 20),
                      ElevatedButton.icon(
                        onPressed: () => ref.invalidate(staysListProvider),
                        icon: const Icon(Icons.refresh_rounded, size: 18),
                        label: const Text('Try Again'),
                      ),
                    ],
                  ),
                ),
              ),
              data: (stays) {
                final filtered = stays.where((s) {
                  final matchDest = _selectedDestination == 'All' ||
                      s.city
                          .toLowerCase()
                          .contains(_selectedDestination.toLowerCase()) ||
                      s.state
                          .toLowerCase()
                          .contains(_selectedDestination.toLowerCase());
                  if (!matchDest) return false;
                  if (_searchQuery.isEmpty) return true;
                  final q = _searchQuery.toLowerCase();
                  return s.title.toLowerCase().contains(q) ||
                      s.city.toLowerCase().contains(q) ||
                      s.state.toLowerCase().contains(q);
                }).toList();

                if (filtered.isEmpty) {
                  return const Center(
                    child: Text(
                      'No verified stays match your search.',
                      style: TextStyle(color: PayanaColors.textMuted),
                    ),
                  );
                }

                if (_showMap) {
                  return _buildMapView(filtered);
                }

                return RefreshIndicator(
                  onRefresh: () async => ref.invalidate(staysListProvider),
                  child: ListView.separated(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
                    itemCount: filtered.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 14),
                    itemBuilder: (context, index) {
                      final stay = filtered[index];
                      return _StayCard(stay: stay);
                    },
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildMapView(List<StaySummary> stays) {
    final center = stays.isNotEmpty
        ? stays.first.coordinates
        : const LatLng(12.9716, 77.5946);
    final activeStay =
        _selectedMapStay != null && stays.any((s) => s.id == _selectedMapStay!.id)
            ? _selectedMapStay!
            : stays.first;

    return Stack(
      children: [
        FlutterMap(
          options: MapOptions(
            initialCenter: center,
            initialZoom: 6.2,
          ),
          children: [
            TileLayer(
              urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
              userAgentPackageName: 'in.payana.payana_app',
            ),
            MarkerLayer(
              markers: stays.map((stay) {
                final isSelected = stay.id == activeStay.id;
                return Marker(
                  point: stay.coordinates,
                  width: 84,
                  height: 36,
                  child: GestureDetector(
                    onTap: () => setState(() => _selectedMapStay = stay),
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 150),
                      alignment: Alignment.center,
                      decoration: BoxDecoration(
                        color: isSelected ? PayanaColors.forest : Colors.white,
                        borderRadius: BorderRadius.circular(20),
                        border: Border.all(
                          color: PayanaColors.forest,
                          width: 1.5,
                        ),
                        boxShadow: [
                          BoxShadow(
                            color: Colors.black.withValues(alpha: 0.18),
                            blurRadius: 6,
                            offset: const Offset(0, 2),
                          ),
                        ],
                      ),
                      child: Text(
                        '₹${stay.nightlyPrice.toStringAsFixed(0)}',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w800,
                          color: isSelected ? Colors.white : PayanaColors.forest,
                        ),
                      ),
                    ),
                  ),
                );
              }).toList(),
            ),
          ],
        ),
        Positioned(
          left: 16,
          right: 16,
          bottom: 16,
          child: InkWell(
            onTap: () {
              Navigator.of(context).push(
                MaterialPageRoute(
                  builder: (_) => StayDetailScreen(stay: activeStay),
                ),
              );
            },
            child: Card(
              elevation: 4,
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Row(
                  children: [
                    ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: activeStay.coverImage.isNotEmpty
                          ? Image.network(
                              activeStay.coverImage,
                              width: 72,
                              height: 72,
                              fit: BoxFit.cover,
                              errorBuilder: (_, _, _) => Container(
                                width: 72,
                                height: 72,
                                color: PayanaColors.mintSoft,
                                child: const Icon(Icons.home_work_rounded),
                              ),
                            )
                          : Container(
                              width: 72,
                              height: 72,
                              color: PayanaColors.mintSoft,
                              child: const Icon(Icons.home_work_rounded),
                            ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            activeStay.title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              fontWeight: FontWeight.w700,
                              fontSize: 15,
                            ),
                          ),
                          const SizedBox(height: 3),
                          Text(
                            '${activeStay.city}, ${activeStay.state}',
                            style: const TextStyle(
                              fontSize: 12.5,
                              color: PayanaColors.textMuted,
                            ),
                          ),
                          const SizedBox(height: 6),
                          Text(
                            '₹${activeStay.nightlyPrice.toStringAsFixed(0)} / night',
                            style: const TextStyle(
                              fontWeight: FontWeight.w800,
                              color: PayanaColors.forest,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const Icon(Icons.chevron_right_rounded,
                        color: PayanaColors.forest),
                  ],
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _StayCard extends StatelessWidget {
  final StaySummary stay;
  const _StayCard({required this.stay});

  @override
  Widget build(BuildContext context) {
    return InkWell(
      borderRadius: BorderRadius.circular(20),
      onTap: () {
        Navigator.of(context).push(
          MaterialPageRoute(
            builder: (_) => StayDetailScreen(stay: stay),
          ),
        );
      },
      child: Card(
        clipBehavior: Clip.antiAlias,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            AspectRatio(
              aspectRatio: 16 / 9,
              child: stay.coverImage.isNotEmpty
                  ? Image.network(
                      stay.coverImage,
                      fit: BoxFit.cover,
                      errorBuilder: (_, _, _) => _placeholder(),
                    )
                  : _placeholder(),
            ),
            Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 3,
                        ),
                        decoration: BoxDecoration(
                          color: PayanaColors.mintSoft,
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: Text(
                          stay.category,
                          style: const TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                            color: PayanaColors.forest,
                          ),
                        ),
                      ),
                      const Spacer(),
                      const Icon(Icons.star_rounded,
                          size: 16, color: PayanaColors.gold),
                      const SizedBox(width: 3),
                      Text(
                        stay.rating.toStringAsFixed(1),
                        style: const TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: 13,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(
                    stay.title,
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                      color: PayanaColors.textPrimary,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${stay.city}, ${stay.state}',
                    style: const TextStyle(
                      fontSize: 13,
                      color: PayanaColors.textMuted,
                    ),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    '₹${stay.nightlyPrice.toStringAsFixed(0)} / night',
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w800,
                      color: PayanaColors.forest,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _placeholder() {
    return Container(
      color: PayanaColors.mintSoft,
      child: const Center(
        child: Icon(Icons.landscape_rounded,
            size: 40, color: PayanaColors.textMuted),
      ),
    );
  }
}
