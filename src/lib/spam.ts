const DISPOSABLE_EMAIL_DOMAINS = new Set([
  "mailinator.com",
  "tempmail.com",
  "guerrillamail.com",
  "10minutemail.com",
  "yopmail.com",
  "trashmail.com",
  "sharklasers.com",
  "dispostable.com",
  "getnada.com",
  "maildrop.cc",
]);

export interface SpamCheckResult {
  ok: boolean;
  status?: number;
  error?: string;
}

/**
 * Validates public OTP requests against honeypot traps, disposable email domains,
 * and Cloudflare Turnstile (enforced fail-closed whenever TURNSTILE_SECRET_KEY is set).
 */
export async function verifyOtpSpamProtection(params: {
  identifier: string;
  honeypot?: unknown;
  turnstileToken?: unknown;
  clientIp?: string;
}): Promise<SpamCheckResult> {
  if (typeof params.honeypot === "string" && params.honeypot.trim().length > 0) {
    return {
      ok: false,
      status: 400,
      error: "Invalid verification request.",
    };
  }

  const atIdx = params.identifier.lastIndexOf("@");
  if (atIdx !== -1) {
    const domain = params.identifier.slice(atIdx + 1).toLowerCase().trim();
    if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) {
      return {
        ok: false,
        status: 400,
        error: "Disposable email addresses are not supported. Please use a permanent email.",
      };
    }
  }

  const turnstileSecret = process.env.TURNSTILE_SECRET_KEY;
  if (turnstileSecret) {
    if (typeof params.turnstileToken !== "string" || !params.turnstileToken.trim()) {
      return {
        ok: false,
        status: 400,
        error: "Please complete the human verification check.",
      };
    }

    try {
      const form = new URLSearchParams({
        secret: turnstileSecret,
        response: params.turnstileToken.trim(),
      });
      if (params.clientIp && params.clientIp !== "unknown") {
        form.set("remoteip", params.clientIp);
      }

      const verifyRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
        signal: AbortSignal.timeout(5000),
      });

      if (!verifyRes.ok) {
        return {
          ok: false,
          status: 503,
          error: "Human verification service unavailable. Please try again.",
        };
      }

      const data = (await verifyRes.json()) as { success?: boolean };
      if (!data.success) {
        return {
          ok: false,
          status: 403,
          error: "Human verification failed. Please refresh and try again.",
        };
      }
    } catch {
      return {
        ok: false,
        status: 503,
        error: "Human verification timed out. Please try again.",
      };
    }
  }

  return { ok: true };
}
