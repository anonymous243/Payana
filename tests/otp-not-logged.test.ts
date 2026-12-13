import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Sign-in codes must never reach logs (CLAUDE.md hard rule 3).
describe("OTP codes are never logged", () => {
  const files = [
    "src/lib/resend.ts",
    "src/lib/sms.ts",
    "src/app/api/auth/send-otp/route.ts",
    "src/app/api/admin/auth/send-otp/route.ts",
  ];
  for (const f of files) {
    it(`${f} passes no code/otp variable to console.*`, () => {
      let src = "";
      try {
        src = readFileSync(join(process.cwd(), f), "utf8");
      } catch {
        return; // file not present in this build
      }
      const calls = src.match(/console\.\w+\(([^;]*)\);/g) || [];
      for (const call of calls) {
        expect(call, call).not.toMatch(/[,(]\s*(code|otp|otpCode|plainCode)\s*[,)]/);
        expect(call, call).not.toMatch(/\$\{\s*(code|otp|otpCode|plainCode)\s*\}/);
      }
    });
  }
});
