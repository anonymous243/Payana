import 'package:flutter/material.dart';

class PayanaColors {
  static const Color forest = Color(0xFF0C2B24);
  static const Color forestLight = Color(0xFF164338);
  static const Color ivory = Color(0xFFFCFBF7);
  static const Color mintSoft = Color(0xFFF4FAF7);
  static const Color border = Color(0xFFE2EFE9);
  static const Color gold = Color(0xFFD4A359);
  static const Color textPrimary = Color(0xFF0C2B24);
  static const Color textMuted = Color(0xFF576A65);
  static const Color danger = Color(0xFFDC2626);
  static const Color success = Color(0xFF16A34A);
}

class PayanaTheme {
  static ThemeData get light {
    final base = ThemeData(
      useMaterial3: true,
      colorScheme: ColorScheme.fromSeed(
        seedColor: PayanaColors.forest,
        primary: PayanaColors.forest,
        secondary: PayanaColors.gold,
        surface: PayanaColors.ivory,
      ),
      scaffoldBackgroundColor: PayanaColors.ivory,
    );

    return base.copyWith(
      appBarTheme: const AppBarTheme(
        backgroundColor: PayanaColors.ivory,
        foregroundColor: PayanaColors.forest,
        elevation: 0,
        scrolledUnderElevation: 0.5,
        centerTitle: false,
      ),
      cardTheme: CardThemeData(
        color: Colors.white,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(20),
          side: const BorderSide(color: PayanaColors.border),
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: Colors.white,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: PayanaColors.border),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: PayanaColors.border),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: const BorderSide(color: PayanaColors.forest, width: 1.5),
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          backgroundColor: PayanaColors.forest,
          foregroundColor: Colors.white,
          minimumSize: const Size(double.infinity, 50),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
          textStyle: const TextStyle(
            fontSize: 15,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
    );
  }
}
