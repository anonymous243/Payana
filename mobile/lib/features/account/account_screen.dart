import 'dart:io';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';
import '../../core/api/api_client.dart';
import '../../core/config/app_config.dart';
import '../../core/theme/app_theme.dart';
import '../auth/auth_provider.dart';
import '../auth/login_screen.dart';
import '../wishlist/saved_stays_screen.dart';
import '../hosting/hosting_screen.dart';

class AccountScreen extends ConsumerStatefulWidget {
  const AccountScreen({super.key});

  @override
  ConsumerState<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends ConsumerState<AccountScreen> {
  bool _dpdpBusy = false;

  Future<void> _exportPersonalData() async {
    setState(() => _dpdpBusy = true);
    final dio = ref.read(dioProvider);

    try {
      final res = await dio.get<List<int>>(
        '/api/account/dpdp/export',
        options: Options(responseType: ResponseType.bytes),
      );
      final bytes = res.data;
      if (bytes == null || bytes.isEmpty) {
        throw Exception('Empty export archive');
      }

      final dir = await getTemporaryDirectory();
      final file = File('${dir.path}/payana_data_archive.json');
      await file.writeAsBytes(bytes, flush: true);

      final openRes = await OpenFilex.open(file.path);
      if (openRes.type != ResultType.done && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Data archive saved to ${file.path}')),
        );
      }
    } on DioException catch (e) {
      final msg =
          (e.response?.data is Map ? e.response?.data['error'] : null) ??
          'Failed to export personal data archive.';
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(msg.toString())));
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('Export error: $e')));
      }
    } finally {
      if (mounted) setState(() => _dpdpBusy = false);
    }
  }

  Future<void> _requestAccountErasure() async {
    final reasonController = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Erase Personal Data?'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Under the DPDP Act 2023, your personal profile (name, email, phone, sessions) will be permanently anonymized and you will be signed out.',
                style: TextStyle(fontSize: 13),
              ),
              const SizedBox(height: 10),
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: PayanaColors.mintSoft,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: PayanaColors.border),
                ),
                child: const Text(
                  'Statutory Retention: Booking financial ledgers and GST tax invoices remain retained for 7 years under Section 36 CGST Act & Section 44AA Income Tax Act.',
                  style: TextStyle(fontSize: 11.5, color: PayanaColors.forest),
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: reasonController,
                decoration: const InputDecoration(
                  labelText: 'Reason (optional)',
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
              backgroundColor: PayanaColors.danger,
              minimumSize: const Size(120, 42),
            ),
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Erase Account'),
          ),
        ],
      ),
    );

    if (confirmed != true || !mounted) return;

    setState(() => _dpdpBusy = true);
    final dio = ref.read(dioProvider);

    try {
      await dio.post(
        '/api/account/dpdp/erasure',
        data: {
          'reason': reasonController.text.trim().isEmpty
              ? 'User requested DPDP erasure from mobile app'
              : reasonController.text.trim(),
        },
      );

      await ref.read(authProvider.notifier).logout();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Personal data anonymized per DPDP Act 2023.'),
            backgroundColor: PayanaColors.forest,
          ),
        );
      }
    } on DioException catch (e) {
      final msg =
          (e.response?.data is Map ? e.response?.data['error'] : null) ??
          'Could not process account erasure request.';
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(msg.toString())));
      }
    } finally {
      if (mounted) setState(() => _dpdpBusy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);

    return Scaffold(
      appBar: AppBar(title: const Text('Account')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (!auth.isAuthenticated)
            Card(
              child: Padding(
                padding: const EdgeInsets.all(20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Sign in to Payana',
                      style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 6),
                    const Text(
                      'Manage your stays, download GST tax invoices, and access DPDP privacy tools.',
                      style: TextStyle(color: PayanaColors.textMuted),
                    ),
                    const SizedBox(height: 16),
                    ElevatedButton(
                      onPressed: () {
                        Navigator.of(context).push(
                          MaterialPageRoute(
                            builder: (_) =>
                                const LoginScreen(initialMode: AuthMode.signIn),
                          ),
                        );
                      },
                      child: const Text('Sign In'),
                    ),
                    const SizedBox(height: 10),
                    OutlinedButton(
                      onPressed: () {
                        Navigator.of(context).push(
                          MaterialPageRoute(
                            builder: (_) =>
                                const LoginScreen(initialMode: AuthMode.signUp),
                          ),
                        );
                      },
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(double.infinity, 48),
                        side: const BorderSide(color: PayanaColors.forest),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                        ),
                      ),
                      child: const Text(
                        'Create New Account',
                        style: TextStyle(
                          color: PayanaColors.forest,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            )
          else ...[
            Card(
              child: Padding(
                padding: const EdgeInsets.all(18),
                child: Row(
                  children: [
                    CircleAvatar(
                      radius: 26,
                      backgroundColor: PayanaColors.forest,
                      child: Text(
                        auth.user!.fullName.isNotEmpty
                            ? auth.user!.fullName[0].toUpperCase()
                            : 'P',
                        style: const TextStyle(
                          color: Colors.white,
                          fontWeight: FontWeight.bold,
                          fontSize: 20,
                        ),
                      ),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            auth.user!.fullName,
                            style: const TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          if (auth.user!.email != null)
                            Text(
                              auth.user!.email!,
                              style: const TextStyle(
                                fontSize: 13,
                                color: PayanaColors.textMuted,
                              ),
                            ),
                          const SizedBox(height: 4),
                          Text(
                            'Role: ${auth.user!.role.toUpperCase()}',
                            style: const TextStyle(
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                              color: PayanaColors.forest,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
            if (auth.user!.role.toLowerCase() == 'host') ...[
              const SizedBox(height: 16),
              Card(
                child: ListTile(
                  leading: const Icon(Icons.home_work_outlined,
                      color: PayanaColors.forest),
                  title: const Text('Hosting',
                      style: TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: const Text('Your guests, arrivals and payouts'),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: () => Navigator.of(context).push(
                    MaterialPageRoute(builder: (_) => const HostingScreen()),
                  ),
                ),
              ),
            ],
            const SizedBox(height: 16),
            Card(
              child: ListTile(
                leading: const Icon(
                  Icons.favorite_border_rounded,
                  color: PayanaColors.forest,
                ),
                title: const Text(
                  'Saved stays',
                  style: TextStyle(fontWeight: FontWeight.w700),
                ),
                trailing: const Icon(Icons.chevron_right_rounded),
                onTap: () => Navigator.of(context).push(
                  MaterialPageRoute(builder: (_) => const SavedStaysScreen()),
                ),
              ),
            ),
            const SizedBox(height: 16),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Row(
                      children: [
                        Icon(
                          Icons.privacy_tip_outlined,
                          color: PayanaColors.forest,
                        ),
                        SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'Privacy & DPDP Act 2023 Rights',
                            style: TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    const Text(
                      'Export a copy of your personal data or request account anonymization.',
                      style: TextStyle(
                        fontSize: 12.5,
                        color: PayanaColors.textMuted,
                      ),
                    ),
                    const SizedBox(height: 14),
                    OutlinedButton.icon(
                      onPressed: _dpdpBusy ? null : _exportPersonalData,
                      icon: const Icon(Icons.download_rounded, size: 18),
                      label: const Text('Download My Data Archive (JSON)'),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(double.infinity, 44),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                        ),
                      ),
                    ),
                    const SizedBox(height: 10),
                    OutlinedButton.icon(
                      onPressed: _dpdpBusy ? null : _requestAccountErasure,
                      icon: const Icon(
                        Icons.delete_outline_rounded,
                        size: 18,
                        color: PayanaColors.danger,
                      ),
                      label: const Text(
                        'Erase My Personal Data',
                        style: TextStyle(color: PayanaColors.danger),
                      ),
                      style: OutlinedButton.styleFrom(
                        minimumSize: const Size(double.infinity, 44),
                        side: const BorderSide(color: PayanaColors.danger),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(12),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 16),
            OutlinedButton.icon(
              onPressed: _dpdpBusy
                  ? null
                  : () => ref.read(authProvider.notifier).logout(),
              icon: const Icon(
                Icons.logout_rounded,
                color: PayanaColors.danger,
              ),
              label: const Text(
                'Sign Out',
                style: TextStyle(color: PayanaColors.danger),
              ),
              style: OutlinedButton.styleFrom(
                minimumSize: const Size(double.infinity, 48),
                side: const BorderSide(color: PayanaColors.danger),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
            ),
          ],
          const SizedBox(height: 20),
          if (!const bool.fromEnvironment('dart.vm.product'))
            Card(
              child: ListTile(
                leading: const Icon(
                  Icons.dns_outlined,
                  color: PayanaColors.forest,
                ),
                title: const Text('API Environment'),
                subtitle: Text(AppConfig.apiBaseUrl),
              ),
            ),
        ],
      ),
    );
  }
}
