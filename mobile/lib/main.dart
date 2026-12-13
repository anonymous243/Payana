import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'core/theme/app_theme.dart';
import 'features/account/account_screen.dart';
import 'features/bookings/trips_screen.dart';
import 'features/stays/stays_screen.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const ProviderScope(child: PayanaApp()));
}

class PayanaApp extends StatelessWidget {
  const PayanaApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Payana Stays',
      debugShowCheckedModeBanner: false,
      theme: PayanaTheme.light,
      home: const PayanaShell(),
    );
  }
}

class PayanaShell extends StatefulWidget {
  const PayanaShell({super.key});

  @override
  State<PayanaShell> createState() => _PayanaShellState();
}

class _PayanaShellState extends State<PayanaShell> {
  int _selectedIndex = 0;

  static const _screens = <Widget>[
    StaysScreen(),
    TripsScreen(),
    AccountScreen(),
  ];

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: IndexedStack(
        index: _selectedIndex,
        children: _screens,
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _selectedIndex,
        backgroundColor: Colors.white,
        indicatorColor: PayanaColors.mintSoft,
        onDestinationSelected: (idx) => setState(() => _selectedIndex = idx),
        destinations: const [
          NavigationDestination(
            icon: Icon(Icons.explore_outlined),
            selectedIcon: Icon(Icons.explore_rounded, color: PayanaColors.forest),
            label: 'Explore',
          ),
          NavigationDestination(
            icon: Icon(Icons.luggage_outlined),
            selectedIcon: Icon(Icons.luggage_rounded, color: PayanaColors.forest),
            label: 'Trips',
          ),
          NavigationDestination(
            icon: Icon(Icons.person_outline_rounded),
            selectedIcon: Icon(Icons.person_rounded, color: PayanaColors.forest),
            label: 'Account',
          ),
        ],
      ),
    );
  }
}
