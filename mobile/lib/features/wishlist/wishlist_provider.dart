import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/api_client.dart';
import '../auth/auth_provider.dart';

/// Saved stay ids for the signed-in user, kept on the server (same list as payana.in).
class WishlistNotifier extends StateNotifier<Set<String>> {
  WishlistNotifier(this._ref) : super(<String>{}) {
    _load();
  }

  final Ref _ref;

  Future<void> _load() async {
    if (!_ref.read(authProvider).isAuthenticated) {
      state = <String>{};
      return;
    }
    try {
      final res = await _ref.read(dioProvider).get('/api/wishlist');
      final ids = ((res.data as Map)['ids'] as List?) ?? const [];
      state = ids.map((e) => e.toString()).toSet();
    } catch (_) {
      // Keep whatever we had; the heart simply shows as not saved.
    }
  }

  /// Returns an error message, or null when the server saved the change.
  Future<String?> toggle(String stayId) async {
    final wasSaved = state.contains(stayId);
    state = wasSaved ? ({...state}..remove(stayId)) : {...state, stayId};
    try {
      await _ref
          .read(dioProvider)
          .post(
            '/api/wishlist',
            data: {'propertyId': stayId, 'saved': !wasSaved},
          );
      return null;
    } on DioException catch (e) {
      // Undo: the server is the source of truth.
      state = wasSaved ? {...state, stayId} : ({...state}..remove(stayId));
      final data = e.response?.data;
      return (data is Map ? data['error']?.toString() : null) ??
          'Could not update your saved stays.';
    }
  }
}

final wishlistProvider = StateNotifierProvider<WishlistNotifier, Set<String>>((
  ref,
) {
  // Re-load when the user signs in or out.
  ref.watch(authProvider.select((a) => a.user?.id));
  return WishlistNotifier(ref);
});
