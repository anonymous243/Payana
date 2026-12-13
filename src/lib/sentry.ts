/**
 * Lightweight Sentry Error Reporter with strict PII Scrubbing.
 * Sends sanitized error events to SENTRY_DSN when configured; no-ops otherwise.
 */

const SENSITIVE_KEY_PATTERN =
  /(password|passwd|secret|token|cookie|authorization|auth|otp|totp|pan|aadhaar|id_number|idnumber|bank|ifsc|account_number|phone|mobile|email)/i;

const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_REGEX = /(?:\+?\d{1,3}[\s-]?)?\b[6-9]\d{9}\b/g;
const PAN_REGEX = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
const AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;

export function scrubPiiString(value: string): string {
  return value
    .replace(EMAIL_REGEX, "[REDACTED_EMAIL]")
    .replace(AADHAAR_REGEX, "[REDACTED_ID]")
    .replace(PHONE_REGEX, "[REDACTED_PHONE]")
    .replace(PAN_REGEX, "[REDACTED_PAN]");
}

export function scrubPii(input: unknown, depth = 0): unknown {
  if (depth > 6 || input === null || input === undefined) {
    return input;
  }
  if (typeof input === "string") {
    return scrubPiiString(input);
  }
  if (typeof input === "number" || typeof input === "boolean") {
    return input;
  }
  if (input instanceof Error) {
    return {
      name: input.name,
      message: scrubPiiString(input.message || ""),
      stack: input.stack ? scrubPiiString(input.stack) : undefined,
    };
  }
  if (Array.isArray(input)) {
    return input.map((item) => scrubPii(item, depth + 1));
  }
  if (typeof input === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = scrubPii(v, depth + 1);
      }
    }
    return out;
  }
  return String(input);
}

function parseSentryDsn(dsn: string): { endpoint: string; publicKey: string } | null {
  try {
    const url = new URL(dsn);
    const publicKey = url.username;
    const projectId = url.pathname.replace(/^\/+/, "");
    if (!publicKey || !projectId) return null;
    const endpoint = `${url.protocol}//${url.host}/api/${projectId}/store/`;
    return { endpoint, publicKey };
  } catch {
    return null;
  }
}

export async function captureExceptionToSentry(
  err: unknown,
  context?: Record<string, unknown>
): Promise<void> {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn || process.env.VITEST) return;

  const parsed = parseSentryDsn(dsn);
  if (!parsed) return;

  const scrubbedErr = scrubPii(err) as { name?: string; message?: string; stack?: string };
  const scrubbedContext = context ? (scrubPii(context) as Record<string, unknown>) : undefined;

  const payload = {
    event_id: crypto.randomUUID().replace(/-/g, ""),
    timestamp: new Date().toISOString(),
    platform: "node",
    level: "error",
    environment: process.env.APP_ENV || process.env.NODE_ENV || "production",
    exception: {
      values: [
        {
          type: scrubbedErr?.name || "Error",
          value: scrubbedErr?.message || scrubPiiString(String(err)),
        },
      ],
    },
    extra: scrubbedContext,
  };

  try {
    await fetch(parsed.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${parsed.publicKey}, sentry_client=payana-sentry/1.0`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    // Never throw from telemetry dispatch
  }
}
