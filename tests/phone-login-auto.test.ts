import { describe, it, expect, afterEach, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import { setInMemorySettings } from "@/lib/settings/store";
import { isPhoneLoginAvailable, isSmsProviderReady, SMS_SENDER_IMPLEMENTED } from "@/lib/phoneLogin";
import { resetDbPlatformSettings } from "./helpers/gstSlabs";
import { GET as providers } from "@/app/api/auth/providers/route";

/**
 * Phone sign-in shows up by itself only when a real SMS sender exists AND the admin switch is on.
 * The sender (Fast2SMS) is built; without its DLT env vars it stays off even if the switch is on.
 */
describe("phone sign-in availability", () => {
  // A settings row saved by an earlier test file would override the in-memory switch used here.
  beforeEach(() => resetDbPlatformSettings());
  afterEach(() => setInMemorySettings({ phone_login_enabled: false }));

  const SMS_VARS = ["SMS_PROVIDER_API_KEY", "SMS_SENDER_ID", "SMS_DLT_TEMPLATE_ID"];
  const setSmsEnv = () => SMS_VARS.forEach((k) => (process.env[k] = "x"));
  const clearSmsEnv = () => SMS_VARS.forEach((k) => delete process.env[k]);

  it("sender is built but stays off without the DLT env vars, even with the switch on", async () => {
    expect(SMS_SENDER_IMPLEMENTED).toBe(true);
    clearSmsEnv();
    setInMemorySettings({ phone_login_enabled: true });
    expect(isSmsProviderReady()).toBe(false);
    expect(await isPhoneLoginAvailable()).toBe(false);
    const data = await (await providers()).json();
    expect(data.phone).toBe(false);
    expect(Object.keys(data).sort()).toEqual(["google", "phone"]); // on/off only, no keys
  });

  it("needs BOTH the env vars and the admin switch", async () => {
    setSmsEnv();
    try {
      expect(isSmsProviderReady()).toBe(true);
      setInMemorySettings({ phone_login_enabled: false });
      expect(await isPhoneLoginAvailable()).toBe(false);
      setInMemorySettings({ phone_login_enabled: true });
      expect(await isPhoneLoginAvailable()).toBe(true);
    } finally {
      clearSmsEnv();
    }
  });

  it("send-otp, verify-otp and the admin switch all use the same check", () => {
    const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
    for (const f of ["src/app/api/auth/send-otp/route.ts", "src/app/api/auth/verify-otp/route.ts"]) {
      expect(read(f), f).toContain("await isPhoneLoginAvailable()");
      expect(read(f), f).not.toContain("isPhoneLoginEnabled");
    }
    expect(read("src/app/api/admin/settings/route.ts")).toContain("!isSmsProviderReady()");
  });

  it("host sign-in hides the 'phone unavailable' notice when the server says phone is on", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "src/app/host/login/page.tsx"), "utf8");
    expect(page).toContain('fetch("/api/auth/providers"');
    expect(page).toMatch(/\{!phoneAvailable && \(\s*<div[^>]*>\s*\{t\("hostLogin\.phoneUnavailable"\)\}/);
  });
});
