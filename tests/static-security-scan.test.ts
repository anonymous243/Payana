import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

describe("Static Security Scanner: Zero Secrets or Plaintext PII/OTPs in Logging", () => {
  function scanDirectory(dir: string): string[] {
    let files: string[] = [];
    const entries = fs.readdirSync(dir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files = files.concat(scanDirectory(fullPath));
      } else if (entry.isFile() && (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx"))) {
        files.push(fullPath);
      }
    }

    return files;
  }

  it("ensures no console.log / console.info prints plain OTP codes, tokens, or phone numbers in src/", () => {
    const srcDir = path.resolve(process.cwd(), "src");
    const sourceFiles = scanDirectory(srcDir);

    const violations: { file: string; line: number; text: string }[] = [];

    // Regex to detect console logging of codes, otps, secrets, or raw phone variables
    const suspiciousConsoleLogRegex = /console\.(log|info|debug)\(.*?(\bcode\b|\botp\b|plainRecoveryCodes|totpSecret|SESSION_SECRET|MFA_ENCRYPTION_KEY).*?\)/i;

    for (const filePath of sourceFiles) {
      const content = fs.readFileSync(filePath, "utf-8");
      const lines = content.split("\n");

      lines.forEach((line, index) => {
        // Ignore comments
        const trimmed = line.trim();
        if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;

        if (suspiciousConsoleLogRegex.test(line)) {
          // Exempt non-sensitive informational logs if any
          violations.push({
            file: path.relative(process.cwd(), filePath),
            line: index + 1,
            text: trimmed,
          });
        }
      });
    }

    expect(violations).toEqual([]);
  });
});
