import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

/**
 * WhatsApp is not connected (only Resend email is). Pages and emails must not say messages
 * were sent on WhatsApp, and the guest booking email must not hand out the host's phone:
 * guests contact hosts through Payana messages.
 */
const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("no claims that WhatsApp messages are sent", () => {
  it("checkout success page says email only", () => {
    const src = read("src/app/checkout/page.tsx");
    expect(src).not.toMatch(/sent to your registered email and WhatsApp/i);
    expect(src).not.toMatch(/WhatsApp phone/i);
  });

  it("emails: no WhatsApp alerts promise, no host phone or wa.me link to the host", () => {
    const src = read("src/lib/resend.ts");
    expect(src).not.toMatch(/WhatsApp alerts/i);
    expect(src).not.toMatch(/wa\.me\/\$\{/);
    expect(src).not.toMatch(/tel:\$\{hostPhone\}/);
    expect(src).toContain("/messages/");
  });

  it("checkout guest details text does not promise WhatsApp updates", () => {
    for (const lang of ["en", "hi", "kn"]) {
      const src = read(`src/lib/i18n/dictionaries/${lang}.ts`);
      const line = src.split("\n").find((l) => l.includes("primaryGuestDesc")) || "";
      expect(line, lang).not.toMatch(/WhatsApp|व्हाट्सएप|ವಾಟ್ಸಾಪ್/);
    }
  });
});
