import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import '../../core/theme/app_theme.dart';
import '../stays/stay_detail_screen.dart';
import '../stays/stays_screen.dart';
import 'wishlist_provider.dart';

class SavedStaysScreen extends ConsumerWidget {
  const SavedStaysScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final saved = ref.watch(wishlistProvider);
    final stays = ref.watch(staysListProvider);
    final money = NumberFormat.currency(
      locale: 'en_IN',
      symbol: '₹',
      decimalDigits: 0,
    );

    return Scaffold(
      appBar: AppBar(title: const Text('Saved stays')),
      body: stays.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, _) => Center(
          child: OutlinedButton(
            onPressed: () => ref.invalidate(staysListProvider),
            child: const Text('Could not load. Try again'),
          ),
        ),
        data: (all) {
          final list = all.where((s) => saved.contains(s.id)).toList();
          if (list.isEmpty) {
            return const Center(
              child: Padding(
                padding: EdgeInsets.all(24),
                child: Text(
                  'No saved stays yet.\nTap the heart on a stay to save it.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: PayanaColors.textMuted),
                ),
              ),
            );
          }
          return ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: list.length,
            separatorBuilder: (_, _) => const SizedBox(height: 10),
            itemBuilder: (context, i) {
              final s = list[i];
              return Card(
                clipBehavior: Clip.antiAlias,
                child: ListTile(
                  contentPadding: const EdgeInsets.all(10),
                  leading: ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: SizedBox(
                      width: 64,
                      height: 64,
                      child: s.coverImage.isNotEmpty
                          ? Image.network(
                              s.coverImage,
                              fit: BoxFit.cover,
                              errorBuilder: (_, _, _) =>
                                  Container(color: PayanaColors.mintSoft),
                            )
                          : Container(color: PayanaColors.mintSoft),
                    ),
                  ),
                  title: Text(
                    s.title,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontWeight: FontWeight.w700),
                  ),
                  subtitle: Text(
                    '${s.city} · ${money.format(s.nightlyPrice)} / night',
                  ),
                  trailing: IconButton(
                    tooltip: 'Remove from saved',
                    icon: const Icon(
                      Icons.favorite_rounded,
                      color: PayanaColors.danger,
                    ),
                    onPressed: () =>
                        ref.read(wishlistProvider.notifier).toggle(s.id),
                  ),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(
                      builder: (_) => StayDetailScreen(stay: s),
                    ),
                  ),
                ),
              );
            },
          );
        },
      ),
    );
  }
}
