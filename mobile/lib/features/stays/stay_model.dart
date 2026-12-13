import 'package:latlong2/latlong.dart';

class StaySummary {
  final String id;
  final String title;
  final String city;
  final String state;
  final String category;
  final double nightlyPrice;
  final double cleaningFee;
  final int maxGuests;
  final String coverImage;
  final double rating;
  final int reviewCount;
  final String description;
  final double? latitude;
  final double? longitude;

  const StaySummary({
    required this.id,
    required this.title,
    required this.city,
    required this.state,
    required this.category,
    required this.nightlyPrice,
    required this.cleaningFee,
    required this.maxGuests,
    required this.coverImage,
    required this.rating,
    required this.reviewCount,
    required this.description,
    this.latitude,
    this.longitude,
  });

  factory StaySummary.fromJson(Map<String, dynamic> json) {
    final rawPhotos = json['photos'];
    String image = (json['cover_photo'] ?? json['image'] ?? '').toString();
    if (image.isEmpty && rawPhotos is List && rawPhotos.isNotEmpty) {
      image = rawPhotos.first.toString();
    }

    return StaySummary(
      id: (json['id'] ?? '').toString(),
      title: (json['title'] ?? 'Payana Homestay').toString(),
      city: (json['city'] ?? json['destination'] ?? 'Karnataka').toString(),
      state: (json['state'] ?? 'India').toString(),
      category: (json['category'] ?? 'Homestay').toString(),
      nightlyPrice: _toDouble(json['nightly_price'] ?? json['base_price'], 4500),
      cleaningFee: _toDouble(json['cleaning_fee'], 0),
      maxGuests: int.tryParse((json['max_guests'] ?? '4').toString()) ?? 4,
      coverImage: image,
      rating: _toDouble(json['rating'], 4.9),
      reviewCount: int.tryParse((json['review_count'] ?? '0').toString()) ?? 0,
      description: (json['description'] ?? '').toString(),
      latitude: json['latitude'] != null
          ? double.tryParse(json['latitude'].toString())
          : null,
      longitude: json['longitude'] != null
          ? double.tryParse(json['longitude'].toString())
          : null,
    );
  }

  /// Resolves real lat/lng if present, or maps known Indian destinations cleanly.
  LatLng get coordinates {
    if (latitude != null && longitude != null) {
      return LatLng(latitude!, longitude!);
    }
    final key = '${city.toLowerCase()} ${state.toLowerCase()}';
    LatLng base = const LatLng(12.4244, 75.7382); // Coorg default
    if (key.contains('hampi') || key.contains('anegundi')) {
      base = const LatLng(15.3350, 76.4600);
    } else if (key.contains('chikmagalur')) {
      base = const LatLng(13.3161, 75.7720);
    } else if (key.contains('goa') ||
        key.contains('assagao') ||
        key.contains('anjuna')) {
      base = const LatLng(15.5937, 73.7600);
    } else if (key.contains('kumarakom') ||
        key.contains('alleppey') ||
        key.contains('kerala')) {
      base = const LatLng(9.6175, 76.4301);
    } else if (key.contains('rishikesh') || key.contains('uttarakhand')) {
      base = const LatLng(30.0869, 78.2676);
    } else if (key.contains('badami') || key.contains('aihole')) {
      base = const LatLng(15.9149, 75.6768);
    } else if (key.contains('wayanad')) {
      base = const LatLng(11.6854, 76.1320);
    } else if (key.contains('ooty')) {
      base = const LatLng(11.4102, 76.6950);
    }

    // Small deterministic jitter per stay ID so pins in the same city do not stack identically
    final hash = id.codeUnits.fold<int>(0, (a, b) => a + b);
    final dLat = ((hash % 11) - 5) * 0.008;
    final dLng = (((hash ~/ 11) % 11) - 5) * 0.008;
    return LatLng(base.latitude + dLat, base.longitude + dLng);
  }

  static double _toDouble(dynamic value, double fallback) {
    if (value == null) return fallback;
    return double.tryParse(value.toString()) ?? fallback;
  }
}
