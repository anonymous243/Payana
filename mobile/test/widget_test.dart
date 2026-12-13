import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:payana_app/features/stays/stays_screen.dart';
import 'package:payana_app/main.dart';

void main() {
  testWidgets('PayanaApp renders bottom navigation shell', (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          staysListProvider.overrideWith((ref) async => []),
        ],
        child: const PayanaApp(),
      ),
    );
    await tester.pump();
    expect(find.text('Explore'), findsOneWidget);
    expect(find.text('Trips'), findsOneWidget);
    expect(find.text('Account'), findsOneWidget);
  });
}
