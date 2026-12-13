import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import {
  normalizeIndianMobile,
  maskIndianMobile,
  cleanSmsVariable,
  isSmsTemplateConfigured,
  sendDltSms,
  sendBookingSmsAlerts,
} from "@/lib/sms";

const ENV = {
  SMS_PROVIDER_API_KEY: "test-key",
  SMS_SENDER_ID: "PAYANA",
  SMS_DLT_TEMPLATE_ID: "111",
  SMS_DLT_TEMPLATE_BOOKING_GUEST: "222",
  SMS_DLT_TEMPLATE_BOOKING_HOST: "333",
};

function setEnv(vars: Record<string, string>) {
  for (const [k, v] of Object.entries(vars)) process.env[k] = v;
}
function clearEnv() {
  for (const k of Object.keys(ENV)) delete process.env[k];
}
function okFetch() {
  return vi.fn(async () => new Response(JSON.stringify({ return: true, request_id: "req1", message: ["ok"] }), { status: 200 }));
}
function sentBody(fetchMock: any, call = 0): URLSearchParams {
  return new URLSearchParams(String(fetchMock.mock.calls[call][1].body));
}

describe("Indian mobile numbers", () => {
  it("normalizes common formats to 10 digits", () => {
    for (const v of ["9876543210", "+91 98765 43210", "+919876543210", "919876543210", "09876543210", "98765-43210"]) {
      expect(normalizeIndianMobile(v), v).toBe("9876543210");
    }
  });
  it("rejects anything that is not an Indian mobile", () => {
    for (const v of ["", "12345", "5876543210", "98765432101", "abc9876543", "+14155552671", null, undefined]) {
      expect(normalizeIndianMobile(v), String(v)).toBeNull();
    }
  });
  it("masks all but the last 4 digits", () => {
    expect(maskIndianMobile("9876543210")).toBe("+91 XXXXXX3210");
  });
});

describe("template variables", () => {
  it("strips the | separator and line breaks and caps at 30 chars", () => {
    expect(cleanSmsVariable("a|b\nc")).toBe("a b c");
    expect(cleanSmsVariable("x".repeat(50))).toHaveLength(30);
    expect(cleanSmsVariable(null)).toBe("");
  });
});

describe("sendDltSms (Fast2SMS DLT route)", () => {
  beforeEach(() => clearEnv());
  afterEach(() => {
    clearEnv();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("does nothing until the env vars are set", async () => {
    const f = okFetch();
    vi.stubGlobal("fetch", f);
    const r = await sendDltSms({ template: "OTP", to: "9876543210", variables: ["123456"] });
    expect(r.ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
    expect(isSmsTemplateConfigured("OTP")).toBe(false);
  });

  it("posts a DLT request with sender, template id, variables and the 10-digit number", async () => {
    setEnv(ENV);
    const f = okFetch();
    vi.stubGlobal("fetch", f);
    const r = await sendDltSms({ template: "OTP", to: "+91 98765 43210", variables: ["123456"] });
    expect(r).toEqual({ ok: true, requestId: "req1" });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = (f as any).mock.calls[0];
    expect(url).toBe("https://www.fast2sms.com/dev/bulkV2");
    expect(init.method).toBe("POST");
    expect(init.headers.authorization).toBe("test-key");
    const body = sentBody(f);
    expect(body.get("route")).toBe("dlt");
    expect(body.get("sender_id")).toBe("PAYANA");
    expect(body.get("message")).toBe("111");
    expect(body.get("variables_values")).toBe("123456");
    expect(body.get("numbers")).toBe("9876543210");
  });

  it("returns an error (never throws) on provider rejection or network failure, and logs no number or code", async () => {
    setEnv(ENV);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ return: false, message: "bad" }), { status: 400 })));
    expect((await sendDltSms({ template: "OTP", to: "9876543210", variables: ["654321"] })).ok).toBe(false);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down 9876543210"); }));
    expect((await sendDltSms({ template: "OTP", to: "9876543210", variables: ["654321"] })).ok).toBe(false);
    const logged = errSpy.mock.calls.flat().join(" ");
    expect(logged).not.toContain("9876543210");
    expect(logged).not.toContain("654321");
  });

  it("refuses invalid numbers without calling the provider", async () => {
    setEnv(ENV);
    const f = okFetch();
    vi.stubGlobal("fetch", f);
    expect((await sendDltSms({ template: "OTP", to: "12345", variables: ["1"] })).ok).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it("sends nothing in staging", async () => {
    setEnv(ENV);
    const prev = process.env.APP_ENV;
    process.env.APP_ENV = "staging";
    const f = okFetch();
    vi.stubGlobal("fetch", f);
    try {
      expect((await sendDltSms({ template: "OTP", to: "9876543210", variables: ["1"] })).ok).toBe(false);
      expect(f).not.toHaveBeenCalled();
    } finally {
      if (prev === undefined) delete process.env.APP_ENV;
      else process.env.APP_ENV = prev;
    }
  });
});

describe("booking SMS alerts", () => {
  afterEach(() => {
    clearEnv();
    vi.unstubAllGlobals();
  });

  const booking = {
    bookingRef: "PAY-ABC123",
    propertyTitle: "Coorg Coffee Estate Stay",
    checkIn: "2026-12-24T00:00:00.000Z",
    nights: 2,
    guestName: "Ravi Kumar",
    guestPhone: "9876543210",
    hostPhone: "9123456780",
  };

  it("sends guest and host SMS; the host SMS has no guest name or phone", async () => {
    setEnv(ENV);
    const f = okFetch();
    vi.stubGlobal("fetch", f);
    await sendBookingSmsAlerts(booking);
    expect(f).toHaveBeenCalledTimes(2);
    const bodies = [sentBody(f, 0), sentBody(f, 1)];
    const guest = bodies.find((b) => b.get("message") === "222")!;
    const host = bodies.find((b) => b.get("message") === "333")!;
    expect(guest.get("numbers")).toBe("9876543210");
    expect(guest.get("variables_values")).toBe("Ravi|PAY-ABC123|Coorg Coffee Estate Stay|2026-12-24");
    expect(host.get("numbers")).toBe("9123456780");
    expect(host.get("variables_values")).toBe("PAY-ABC123|Coorg Coffee Estate Stay|2026-12-24|2");
    expect(host.get("variables_values")).not.toContain("Ravi");
    expect(host.get("variables_values")).not.toContain("9876543210");
  });

  it("skips a template whose id is not set", async () => {
    setEnv({ ...ENV, SMS_DLT_TEMPLATE_BOOKING_HOST: "" });
    const f = okFetch();
    vi.stubGlobal("fetch", f);
    await sendBookingSmsAlerts(booking);
    expect(f).toHaveBeenCalledTimes(1);
    expect(sentBody(f).get("message")).toBe("222");
  });
});

describe("wiring", () => {
  const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");
  it("send-otp sends the OTP through the DLT OTP template and stores the 10-digit number", () => {
    const src = read("src/app/api/auth/send-otp/route.ts");
    expect(src).toContain('sendDltSms({ template: "OTP", to: cleanIdentifier, variables: [code] })');
    expect(src).toContain("normalizeIndianMobile(cleanIdentifier)");
    expect(src).not.toContain("+91 ${cleanIdentifier}");
  });
  it("verify-otp normalizes the number the same way", () => {
    expect(read("src/app/api/auth/verify-otp/route.ts")).toContain("normalizeIndianMobile(cleanIdentifier)");
  });
  it("payment verify sends booking SMS only on first confirmation (after the replay return)", () => {
    const src = read("src/app/api/payments/verify/route.ts");
    const replay = src.indexOf("if (captureResult.alreadyConfirmed)");
    const sms = src.indexOf("sendBookingSmsAlerts({");
    expect(replay).toBeGreaterThan(0);
    expect(sms).toBeGreaterThan(replay);
  });
});
