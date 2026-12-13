import { NextResponse } from "next/server";
import { getAuthenticatedUser, SessionPayload } from "@/lib/auth";
import { logAuditEvent } from "@/lib/auditLog";
import { hasPermission, Permission, ROLE_PERMISSIONS } from "@/lib/permissions";

export { hasPermission, ROLE_PERMISSIONS };
export type { Permission };

export type AuthResult =
  | { user: SessionPayload; errorResponse?: never }
  | { user?: never; errorResponse: NextResponse };

export type { AdminRole } from "@/lib/permissions";
import { isAdminRole, type AdminRole } from "@/lib/permissions";

export type Role = AdminRole | "host" | "guest";

/**
 * Universal CSRF Defense
 * Enforces Origin / Sec-Fetch-Site validation on EVERY non-GET /api route.
 * Excludes only webhooks and cron tasks (which rely on cryptographic HMAC / Bearer secrets).
 * Fails closed with 403 on missing, malformed, or mismatched Origin.
 */
export function verifyCsrfOrigin(req: Request): NextResponse | null {
  const method = req.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return null;
  }

  const url = new URL(req.url);

  // Exclude non-API routes
  if (!url.pathname.startsWith("/api")) {
    return null;
  }

  // Webhooks and cron endpoints are excluded (authenticated via HMAC signatures or bearer secrets)
  if (
    url.pathname.startsWith("/api/cron") ||
    url.pathname.startsWith("/api/payments/webhook") ||
    url.pathname === "/api/csp-report"
  ) {
    return null;
  }

  // Check Sec-Fetch-Site: same-origin (browser standard)
  const secFetchSite = req.headers.get("sec-fetch-site");
  if (secFetchSite === "same-origin") {
    return null;
  }

  const headerOrigin = req.headers.get("origin");
  let origin = headerOrigin;
  if (!origin && req.headers.get("referer")) {
    try {
      origin = new URL(req.headers.get("referer")!).origin;
    } catch {
      // ignore parse error
    }
  }

  if (!origin) {
    return NextResponse.json(
      { error: "Forbidden: Missing Origin header on mutation (CSRF defense)." },
      { status: 403 }
    );
  }

  try {
    const originHost = new URL(origin).host.toLowerCase();
    const appUrl = process.env.NEXT_PUBLIC_APP_URL;
    const requestHost = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").toLowerCase();

    let isMatch = false;
    if (appUrl) {
      const appHost = new URL(appUrl).host.toLowerCase();
      if (originHost === appHost) {
        isMatch = true;
      }
    }

    if (!isMatch && requestHost && originHost === requestHost) {
      isMatch = true;
    }

    // Local development and test fallbacks
    if (!isMatch && (originHost.startsWith("localhost") || originHost.startsWith("127.0.0.1"))) {
      if (process.env.NODE_ENV !== "production") {
        isMatch = true;
      }
    }

    if (!isMatch) {
      return NextResponse.json(
        { error: `Forbidden: Origin mismatch '${originHost}' does not match authorized application origin (CSRF defense).` },
        { status: 403 }
      );
    }
  } catch {
    return NextResponse.json(
      { error: "Forbidden: Malformed Origin header (CSRF defense)." },
      { status: 403 }
    );
  }

  return null;
}

export const STEP_UP_MAX_AGE_MS = 5 * 60 * 1000; // 5 minutes

export function isStepUpValid(stepUpVerifiedAt?: string | number | null): boolean {
  if (!stepUpVerifiedAt) return false;
  const verifiedTime =
    typeof stepUpVerifiedAt === "number"
      ? stepUpVerifiedAt
      : new Date(stepUpVerifiedAt).getTime();
  if (isNaN(verifiedTime)) return false;
  return Date.now() - verifiedTime <= STEP_UP_MAX_AGE_MS;
}

/**
 * Step-up Re-authentication Verification
 * Server-side check enforced for payout approval, refunds, role changes, and document-key actions.
 * Backed by step_up_verified_at timestamp on the session (valid for 5 minutes).
 */
export async function verifyStepUpAuth(
  req: Request,
  user?: SessionPayload
): Promise<NextResponse | null> {
  // In automated Vitest test suite when not testing step-up specifically
  if (process.env.NODE_ENV === "test" && !req.headers.get("x-require-stepup")) {
    return null;
  }

  const currentUser = user || (await getAuthenticatedUser(req));
  if (!currentUser) {
    return NextResponse.json(
      { error: "Unauthorized: Active admin session required." },
      { status: 401 }
    );
  }

  if (!isStepUpValid(currentUser.step_up_verified_at)) {
    return NextResponse.json(
      {
        error: "Forbidden: Step-up re-authentication required for high-risk operations (valid for 5 minutes).",
        requiresStepUp: true,
        code: "STEP_UP_REQUIRED",
      },
      { status: 403 }
    );
  }

  return null;
}

/**
 * Maker-Checker Rule
 * Asserts that the admin who created a batch payout cannot be the one approving it.
 */
export function verifyMakerChecker(creatorId?: string | number | null, approverId?: string | number | null): NextResponse | null {
  if (creatorId && approverId && String(creatorId) === String(approverId)) {
    return NextResponse.json(
      {
        error: "Forbidden: Maker-checker violation: Payout creator cannot self-approve payout.",
      },
      { status: 403 }
    );
  }
  return null;
}

export function verifyAdminMfaEnrolled(req: Request, user: SessionPayload): NextResponse | null {
  if (!isAdminRole(user.role)) return null;

  try {
    const url = new URL(req.url);
    // MFA setup and logout routes are exempt so unenrolled admins can set up MFA or sign out
    if (
      url.pathname.startsWith("/api/admin/auth/mfa/setup") ||
      url.pathname === "/api/admin/auth/login" ||
      url.pathname === "/api/auth/logout"
    ) {
      return null;
    }

    // Only enforced on /api/admin/* routes
    if (!url.pathname.startsWith("/api/admin")) {
      return null;
    }

    if (user.mfa_enrolled !== true) {
      return NextResponse.json(
        {
          error: "Forbidden: MFA enrollment required before administrative access is granted.",
          code: "MFA_ENROLLMENT_REQUIRED",
          requiresMfaEnrollment: true,
        },
        { status: 403 }
      );
    }
  } catch {}

  return null;
}

/**
 * Enforces authenticated session on an API route. Default Deny.
 * Automatically executes CSRF Origin validation on non-GET methods.
 */
export async function requireAuth(req: Request): Promise<AuthResult> {
  const csrfError = verifyCsrfOrigin(req);
  if (csrfError) return { errorResponse: csrfError };

  const user = await getAuthenticatedUser(req);
  if (!user) {
    return {
      errorResponse: NextResponse.json(
        { error: "Unauthorized: Active session required." },
        { status: 401 }
      ),
    };
  }
  return { user };
}

/**
 * Enforces admin clearance with CSRF Origin validation. Default Deny.
 */
export async function requireAdmin(req: Request): Promise<AuthResult> {
  const csrfError = verifyCsrfOrigin(req);
  if (csrfError) return { errorResponse: csrfError };

  const user = await getAuthenticatedUser(req);
  if (!user) {
    return {
      errorResponse: NextResponse.json(
        { error: "Unauthorized: Active admin session required." },
        { status: 401 }
      ),
    };
  }

  if (!isAdminRole(user.role)) {
    logAuditEvent({
      category: "security",
      eventType: "PERMISSION_DENIED",
      actor: String(user.email || user.id || "unknown"),
      referenceId: user.id ? String(user.id) : undefined,
      description: `Access denied to ${req.method} ${new URL(req.url).pathname}: role '${user.role}' lacks administrator clearance`,
      req,
      metadata: {
        method: req.method,
        path: new URL(req.url).pathname,
        userRole: user.role,
        requiredRole: "admin_console",
      },
    }).catch(() => {});

    return {
      errorResponse: NextResponse.json(
        { error: "Forbidden: Administrator clearance required." },
        { status: 403 }
      ),
    };
  }

  const mfaError = verifyAdminMfaEnrolled(req, user);
  if (mfaError) return { errorResponse: mfaError };

  return { user };
}

/**
 * Enforces a single named permission ("resource:action", see src/lib/permissions.ts) on an
 * API route. Default deny; unknown roles and unknown permissions are denied.
 * Role names are never accepted here.
 */
export async function requirePermission(
  req: Request,
  required: Permission
): Promise<AuthResult> {
  const csrfError = verifyCsrfOrigin(req);
  if (csrfError) return { errorResponse: csrfError };

  const user = await getAuthenticatedUser(req);
  if (!user) {
    return {
      errorResponse: NextResponse.json(
        { error: "Unauthorized: Active session required." },
        { status: 401 }
      ),
    };
  }

  const mfaError = verifyAdminMfaEnrolled(req, user);
  if (mfaError) return { errorResponse: mfaError };

  const role = (user.role || "").toLowerCase();

  if (typeof required !== "string" || !hasPermission(role, required)) {
    logAuditEvent({
      category: "security",
      eventType: "PERMISSION_DENIED",
      actor: String(user.email || user.id || "unknown"),
      referenceId: user.id ? String(user.id) : undefined,
      description: `Access denied to ${req.method} ${new URL(req.url).pathname}: role '${user.role}' lacks required permission '${String(required)}'`,
      req,
      metadata: {
        method: req.method,
        path: new URL(req.url).pathname,
        userRole: user.role,
        requiredPermission: required,
      },
    }).catch(() => {});

    return {
      errorResponse: NextResponse.json(
        { error: `Forbidden: Role '${user.role}' lacks required permission '${String(required)}'.` },
        { status: 403 }
      ),
    };
  }

  return { user };
}

/**
 * Strictly requires Super Administrator role.
 */
export async function requireSuperAdmin(req: Request): Promise<AuthResult> {
  const auth = await requireAdmin(req);
  if (auth.errorResponse) return auth;
  const role = (auth.user?.role || "").toLowerCase();
  if (role !== "super_admin") {
    logAuditEvent({
      category: "security",
      eventType: "PERMISSION_DENIED",
      actor: String(auth.user?.email || auth.user?.id || "unknown"),
      referenceId: auth.user?.id ? String(auth.user.id) : undefined,
      description: `Access denied to ${req.method} ${new URL(req.url).pathname}: Super Administrator clearance required (current role: '${auth.user?.role}')`,
      req,
      metadata: {
        method: req.method,
        path: new URL(req.url).pathname,
        userRole: auth.user?.role,
        requiredRole: "super_admin",
      },
    }).catch(() => {});

    return {
      errorResponse: NextResponse.json(
        { error: `Forbidden: Super Administrator clearance required (current role: '${auth.user?.role}').` },
        { status: 403 }
      ),
    };
  }
  return auth;
}
