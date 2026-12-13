import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

/**
 * The old bell kept a notification list in the browser (localStorage) that showed sample
 * WhatsApp/booking alerts, not real events. It was removed; this keeps it from coming back.
 * Real updates live on the server (e.g. guest messages with unread counts).
 */
function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? sourceFiles(full) : /\.(ts|tsx)$/.test(e.name) ? [full] : [];
  });
}

describe("No browser-only notification list", () => {
  it("the old notification store and bell are gone", () => {
    expect(fs.existsSync(path.join(process.cwd(), "src/lib/notifications.ts"))).toBe(false);
    expect(fs.existsSync(path.join(process.cwd(), "src/components/NotificationCenter.tsx"))).toBe(false);
  });

  it("no page writes notifications into localStorage", () => {
    const offenders = sourceFiles(path.join(process.cwd(), "src")).filter((f) => {
      const text = fs.readFileSync(f, "utf8");
      return /addNotification\(|payana_whatsapp_push_banner|localStorage\.setItem\(\s*["'`]payana_app_notifications/.test(text);
    });
    expect(offenders).toEqual([]);
  });
});
