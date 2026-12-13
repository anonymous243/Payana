import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { en } from "../src/lib/i18n/dictionaries/en";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("navbar account menu", () => {
  const nav = read("src/components/Navbar.tsx");

  it("signed-out menu offers one sign-in entry (sign up is switched on the form), host entry and help", () => {
    expect(nav).toContain("onOpenSignIn()");
    expect(nav).not.toContain("mode=signup");
    expect(nav).toContain('href="/host/login"');
    expect(nav).toContain('href="/help"');
  });

  it("signed-in state comes from the server session only", () => {
    expect(nav).toContain('fetch("/api/auth/me"');
    expect(nav).not.toMatch(/localStorage\.getItem/);
  });

  it("menu closes on Escape and outside click", () => {
    expect(nav).toContain('e.key === "Escape"');
    expect(nav).toContain('"mousedown"');
  });

  it("new menu texts exist", () => {
    const n = en.nav as Record<string, string>;
    for (const k of ["signUp", "hostSignIn", "helpSupport", "menu"]) expect(n[k], k).toBeTruthy();
  });

  it("sign-in form: no Sign in / Sign up tabs; one switch line near the top", () => {
    const form = read("src/components/GuestSignInForm.tsx");
    expect(form).not.toContain('role="tablist"');
    expect(form).toContain("New to Payana? ");
    expect(form).toContain("Already have an account? ");
    // the switch line sits right under the heading, before the email form
    expect(form.indexOf("New to Payana? ")).toBeLessThan(form.indexOf("<form onSubmit={requestOtp}"));
  });

  it("language switch is a compact globe button", () => {
    const ls = read("src/components/LanguageSelector.tsx");
    expect(ls).toContain("GlobeIcon");
    expect(ls).toContain('aria-haspopup="listbox"');
  });
});
